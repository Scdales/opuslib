import ExpoModulesCore
import AVFoundation

public class OpuslibModule: Module {
  private let stateLock = NSLock()
  private let encoderLock = NSLock()
  private var encoderSessions: [Int: PcmEncoderSession] = [:]
  private var nextEncoderHandle: Int = 1
  private var audioEngineManager: AudioEngineManager?
  private var isStreaming = false
  private var isStarting = false
  private var startCancelled = false

  public func definition() -> ModuleDefinition {
    Name("Opuslib")

    Events("audioChunk", "amplitude", "audioStarted", "audioEnd", "error")

    AsyncFunction("getPermissionsAsync") { () -> [String: Any] in
      return self.currentPermissionResponse()
    }

    AsyncFunction("requestPermissionsAsync") { (promise: Promise) in
      self.requestPermissionResponse { response in
        promise.resolve(response)
      }
    }

    AsyncFunction("startStreaming") { (config: AudioConfig, promise: Promise) in
      self.startStreaming(config: config, promise: promise)
    }

    AsyncFunction("stopStreaming") {
      self.stopStreamingSync()
    }

    Function("pauseStreaming") {
      self.pauseStreaming()
    }

    Function("resumeStreaming") {
      self.resumeStreaming()
    }

    Function("createEncoder") { (config: OpusEncoderConfigRecord) throws -> [String: Any] in
      return try self.createEncoderSession(config: config)
    }

    Function("encodeEncoder") { (handle: Int, pcmBytes: Data) throws -> [[String: Any]] in
      return try self.encodeEncoderSession(handle: handle, pcmBytes: pcmBytes)
    }

    Function("finishEncoder") { (handle: Int) throws -> [[String: Any]] in
      return try self.finishEncoderSession(handle: handle)
    }

    Function("cancelEncoder") { (handle: Int) in
      self.cancelEncoderSession(handle: handle)
    }

    OnDestroy {
      self.stopStreamingSync()
      self.cancelAllEncoderSessions()
    }
  }

  private func withStateLock<T>(_ body: () -> T) -> T {
    stateLock.lock()
    defer { stateLock.unlock() }
    return body()
  }

  private func withEncoderLock<T>(_ body: () -> T) -> T {
    encoderLock.lock()
    defer { encoderLock.unlock() }
    return body()
  }

  private func validateConfig(_ config: AudioConfig) throws {
    try OpusEncoder.validateConfig(
      sampleRate: config.sampleRate,
      channels: config.channels,
      bitrate: config.bitrate,
      frameSizeMs: config.frameSize,
      dredDurationMs: config.dredDuration ?? 0
    )

    if let framesPerCallback = config.framesPerCallback,
       framesPerCallback < 1 || framesPerCallback > OpusEncoder.maxFramesPerCallback {
      throw AudioStreamException(
        code: "INVALID_AUDIO_CONFIG",
        message: "framesPerCallback must be between 1 and \(OpusEncoder.maxFramesPerCallback)."
      )
    }

    if let interval = config.amplitudeEventInterval, !interval.isFinite || interval <= 0 {
      throw AudioStreamException(
        code: "INVALID_AUDIO_CONFIG",
        message: "amplitudeEventInterval must be a finite number greater than 0."
      )
    }
  }

  private func startStreaming(config: AudioConfig, promise: Promise) {
    do {
      try validateConfig(config)
    } catch {
      promise.reject(error)
      return
    }

    let acquired: Bool = withStateLock {
      if isStreaming || isStarting {
        return false
      }
      isStarting = true
      startCancelled = false
      return true
    }

    guard acquired else {
      promise.reject(
        AudioStreamException(
          code: "ALREADY_STREAMING",
          message: "Audio streaming is already active"
        )
      )
      return
    }

    requestPermissionResponse { [weak self] response in
      guard let self = self else {
        promise.reject(
          AudioStreamException(
            code: "AUDIO_CAPTURE_ERROR",
            message: "Opuslib module was released"
          )
        )
        return
      }

      let cancelledBeforeEngine: Bool = self.withStateLock {
        if self.startCancelled {
          self.isStarting = false
          self.startCancelled = false
          return true
        }
        return false
      }

      if cancelledBeforeEngine {
        promise.resolve(nil)
        return
      }

      guard (response["granted"] as? Bool) == true else {
        self.withStateLock {
          self.isStarting = false
          self.startCancelled = false
        }
        promise.reject(
          AudioStreamException(
            code: "PERMISSION_DENIED",
            message: "Microphone permission not granted"
          )
        )
        return
      }

      let manager = AudioEngineManager(config: config)

      manager.setOnAudioChunk { [weak self] frames, timestamp, sequenceNumber, duration, frameCount in
        let frameObjects: [[String: Any]] = frames.map { frame in
          var obj: [String: Any] = ["data": frame.data]
          if let level = frame.audioLevel {
            obj["audioLevel"] = level
          }
          return obj
        }
        let firstData = frames.first?.data ?? Data()
        self?.sendEvent("audioChunk", [
          "data": firstData,
          "frames": frameObjects,
          "timestamp": timestamp,
          "sequenceNumber": sequenceNumber,
          "duration": duration,
          "frameCount": frameCount
        ])
      }

      manager.setOnStarted { [weak self] timestamp, sampleRate, channels, bitrate, frameSize, preSkip in
        self?.sendEvent("audioStarted", [
          "timestamp": timestamp,
          "sampleRate": sampleRate,
          "channels": channels,
          "bitrate": bitrate,
          "frameSize": frameSize,
          "preSkip": preSkip
        ])
      }

      manager.setOnEnd { [weak self] timestamp, totalDuration, totalPackets, totalFrames in
        self?.sendEvent("audioEnd", [
          "timestamp": timestamp,
          "totalDuration": totalDuration,
          "totalPackets": totalPackets,
          "totalFrames": totalFrames,
          "totalCallbacks": totalPackets
        ])
      }

      manager.setOnAmplitude { [weak self] rms, peak, timestamp in
        self?.sendEvent("amplitude", [
          "rms": rms,
          "peak": peak,
          "timestamp": timestamp
        ])
      }

      manager.setOnError { [weak self, weak manager] error, isFatal in
        if isFatal {
          self?.withStateLock {
            if let manager = manager, self?.audioEngineManager === manager {
              self?.audioEngineManager = nil
              self?.isStreaming = false
            }
          }
        }
        let code = (error as? AudioStreamException)?.code ?? "AUDIO_CAPTURE_ERROR"
        let message = (error as? AudioStreamException)?.reason ?? error.localizedDescription
        self?.sendEvent("error", [
          "code": code,
          "message": message
        ])
      }

      do {
        try manager.prepareAndStartEngine()

        let committed: Bool = self.withStateLock {
          if self.startCancelled {
            self.isStarting = false
            self.startCancelled = false
            return false
          }
          self.audioEngineManager = manager
          self.isStreaming = true
          self.isStarting = false
          return true
        }

        if !committed {
          manager.abortBeforeStart()
          promise.resolve(nil)
          return
        }

        manager.beginDelivering()
        promise.resolve(nil)
      } catch {
        self.withStateLock {
          self.isStarting = false
          self.startCancelled = false
        }
        promise.reject(error)
      }
    }
  }

  private func stopStreamingSync() {
    let manager: AudioEngineManager? = withStateLock {
      if isStarting {
        startCancelled = true
      }
      guard isStreaming else { return nil }
      let current = audioEngineManager
      audioEngineManager = nil
      isStreaming = false
      return current
    }

    manager?.stop()
  }

  private func pauseStreaming() {
    let manager: AudioEngineManager? = withStateLock {
      return isStreaming ? audioEngineManager : nil
    }
    manager?.pause()
  }

  private func resumeStreaming() {
    let manager: AudioEngineManager? = withStateLock {
      return isStreaming ? audioEngineManager : nil
    }
    manager?.resume()
  }

  private func createEncoderSession(config: OpusEncoderConfigRecord) throws -> [String: Any] {
    let session = try PcmEncoderSession(config: config)
    let handle: Int = withEncoderLock {
      let assigned = nextEncoderHandle
      nextEncoderHandle += 1
      encoderSessions[assigned] = session
      return assigned
    }

    return [
      "handle": handle,
      "sampleRate": session.sampleRate,
      "channels": session.channels,
      "bitrate": session.bitrate,
      "frameSize": session.frameSizeMs,
      "samplesPerFrame": session.samplesPerFrame,
      "preSkip": session.preSkip
    ]
  }

  private func encodeEncoderSession(handle: Int, pcmBytes: Data) throws -> [[String: Any]] {
    let session: PcmEncoderSession? = withEncoderLock {
      encoderSessions[handle]
    }

    guard let session = session else {
      throw AudioStreamException(
        code: "ENCODER_CLOSED",
        message: "Opus encoder is already closed."
      )
    }

    return try session.encode(pcmBytes: pcmBytes)
  }

  private func finishEncoderSession(handle: Int) throws -> [[String: Any]] {
    let session: PcmEncoderSession? = withEncoderLock {
      encoderSessions.removeValue(forKey: handle)
    }

    guard let session = session else {
      throw AudioStreamException(
        code: "ENCODER_CLOSED",
        message: "Opus encoder is already closed."
      )
    }

    return try session.finish()
  }

  private func cancelEncoderSession(handle: Int) {
    let session: PcmEncoderSession? = withEncoderLock {
      encoderSessions.removeValue(forKey: handle)
    }

    session?.cancel()
  }

  private func cancelAllEncoderSessions() {
    let sessions: [PcmEncoderSession] = withEncoderLock {
      let all = Array(encoderSessions.values)
      encoderSessions.removeAll()
      return all
    }

    for session in sessions {
      session.cancel()
    }
  }

  private func currentPermissionResponse() -> [String: Any] {
    let status: String
    if #available(iOS 17.0, *) {
      switch AVAudioApplication.shared.recordPermission {
      case .granted:
        status = "granted"
      case .denied:
        status = "denied"
      case .undetermined:
        status = "undetermined"
      @unknown default:
        status = "denied"
      }
    } else {
      switch AVAudioSession.sharedInstance().recordPermission {
      case .granted:
        status = "granted"
      case .denied:
        status = "denied"
      case .undetermined:
        status = "undetermined"
      @unknown default:
        status = "denied"
      }
    }

    return [
      "status": status,
      "granted": status == "granted",
      "canAskAgain": status == "undetermined",
      "expires": "never"
    ]
  }

  private func requestPermissionResponse(completion: @escaping ([String: Any]) -> Void) {
    let current = currentPermissionResponse()
    if let status = current["status"] as? String, status != "undetermined" {
      completion(current)
      return
    }

    let handleResult: (Bool) -> Void = { granted in
      completion([
        "status": granted ? "granted" : "denied",
        "granted": granted,
        "canAskAgain": false,
        "expires": "never"
      ])
    }

    if #available(iOS 17.0, *) {
      AVAudioApplication.requestRecordPermission(completionHandler: handleResult)
    } else {
      AVAudioSession.sharedInstance().requestRecordPermission(handleResult)
    }
  }
}

struct AudioConfig: Record {
  @Field var sampleRate: Int = 16000
  @Field var channels: Int = 1
  @Field var bitrate: Int = 24000
  @Field var frameSize: Double = 20.0
  @Field var packetDuration: Double? = nil
  @Field var framesPerCallback: Int? = 1
  @Field var dredDuration: Int? = 0
  @Field var enableAmplitudeEvents: Bool? = false
  @Field var amplitudeEventInterval: Double? = 16.0
  @Field var enableAudioLevel: Bool? = false
  @Field var saveDebugAudio: Bool? = false
  @Field var iosAudioSession: IOSAudioSessionConfig? = nil
}

struct IOSAudioSessionConfig: Record {
  @Field var category: String = "record"
  @Field var mode: String = "measurement"
  @Field var options: [String]? = nil
}

struct OpusEncoderConfigRecord: Record {
  @Field var sampleRate: Int = 16000
  @Field var channels: Int = 1
  @Field var bitrate: Int = 24000
  @Field var frameSize: Double = 20.0
  @Field var enableAudioLevel: Bool? = false
}

final class AudioStreamException: Exception, @unchecked Sendable {
  private let errorCode: String
  private let errorMessage: String

  init(code: String, message: String) {
    self.errorCode = code
    self.errorMessage = message
    super.init()
  }

  override var code: String {
    errorCode
  }

  override var reason: String {
    errorMessage
  }
}
