import AVFoundation
import ExpoModulesCore

private final class AtomicBool: @unchecked Sendable {
  private let lock = NSLock()
  private var value: Bool

  init(_ initialValue: Bool) {
    self.value = initialValue
  }

  func get() -> Bool {
    lock.lock()
    defer { lock.unlock() }
    return value
  }

  func set(_ newValue: Bool) {
    lock.lock()
    value = newValue
    lock.unlock()
  }

  func exchange(_ newValue: Bool) -> Bool {
    lock.lock()
    defer { lock.unlock() }
    let previous = value
    value = newValue
    return previous
  }
}

class AudioEngineManager {
  private let lifecycleLock = NSLock()
  private var audioEngine: AVAudioEngine?
  private var inputNode: AVAudioInputNode?
  private var processor: AudioProcessor?
  private let config: AudioConfig

  private var active = false
  private let isRecording = AtomicBool(false)
  private let isPaused = AtomicBool(false)
  private let isInterrupted = AtomicBool(false)
  private var audioSessionActivated = false

  private var onAudioChunk: (([EncodedFrame], Double, Int, Double, Int) -> Void)?
  private var onStarted: ((_ timestamp: Double, _ sampleRate: Int, _ channels: Int, _ bitrate: Int, _ frameSize: Double, _ preSkip: Int) -> Void)?
  private var onEnd: ((_ timestamp: Double, _ totalDuration: Double, _ totalPackets: Int, _ totalFrames: Int) -> Void)?
  private var onAmplitude: ((Float, Float, Double) -> Void)?
  private var onError: ((Error, Bool) -> Void)?

  init(config: AudioConfig) {
    self.config = config

    NotificationCenter.default.addObserver(
      self,
      selector: #selector(handleInterruption),
      name: AVAudioSession.interruptionNotification,
      object: nil
    )
  }

  private func withLifecycleLock<T>(_ body: () throws -> T) rethrows -> T {
    lifecycleLock.lock()
    defer { lifecycleLock.unlock() }
    return try body()
  }

  func prepareAndStartEngine() throws {
    try withLifecycleLock {
      guard !active, processor == nil else {
        throw AudioStreamException(
          code: "ALREADY_STREAMING",
          message: "Audio streaming is already active"
        )
      }

      var localProcessor: AudioProcessor?
      var localEngine: AVAudioEngine?
      var localInputNode: AVAudioInputNode?
      var tapInstalled = false

      do {
        try configureAudioSessionLocked()

        let proc = AudioProcessor(config: config)
        proc.setOnAudioChunk { [weak self] frames, timestamp, seq, duration, frameCount in
          self?.onAudioChunk?(frames, timestamp, seq, duration, frameCount)
        }
        proc.setOnStarted { [weak self] timestamp, sampleRate, channels, bitrate, frameSize, preSkip in
          self?.onStarted?(timestamp, sampleRate, channels, bitrate, frameSize, preSkip)
        }
        proc.setOnEnd { [weak self] timestamp, totalDuration, totalPackets, totalFrames in
          self?.onEnd?(timestamp, totalDuration, totalPackets, totalFrames)
        }
        proc.setOnAmplitude { [weak self] rms, peak, timestamp in
          self?.onAmplitude?(rms, peak, timestamp)
        }
        proc.setOnError { [weak self] error in
          self?.onError?(error, false)
        }

        var debugURL: URL? = nil
        if config.saveDebugAudio == true {
          let documentsPath = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
          let timestamp = Date().timeIntervalSince1970
          debugURL = documentsPath.appendingPathComponent("debug_pcm_\(timestamp).raw")
        }

        try proc.prepare(debugFileURL: debugURL)
        localProcessor = proc

        let engine = AVAudioEngine()
        localEngine = engine
        let input = engine.inputNode
        localInputNode = input

        let hardwareFormat = input.outputFormat(forBus: 0)
        guard hardwareFormat.sampleRate > 0, hardwareFormat.channelCount > 0 else {
          throw AudioStreamException(
            code: "AUDIO_CAPTURE_ERROR",
            message: "Audio input hardware format is unavailable"
          )
        }

        guard let outputFormat = AVAudioFormat(
          commonFormat: .pcmFormatInt16,
          sampleRate: Double(config.sampleRate),
          channels: AVAudioChannelCount(config.channels),
          interleaved: true
        ) else {
          throw AudioStreamException(
            code: "AUDIO_CAPTURE_ERROR",
            message: "Failed to create target audio format"
          )
        }

        guard let converter = AVAudioConverter(from: hardwareFormat, to: outputFormat) else {
          throw AudioStreamException(
            code: "AUDIO_CAPTURE_ERROR",
            message: "Failed to create audio converter"
          )
        }

        isPaused.set(false)
        isInterrupted.set(false)

        let bufferSize: AVAudioFrameCount = 1024
        input.installTap(
          onBus: 0,
          bufferSize: bufferSize,
          format: hardwareFormat
        ) { [weak self] buffer, _ in
          self?.onTapBuffer(buffer, converter: converter, processor: proc)
        }
        tapInstalled = true

        try engine.start()

        processor = proc
        audioEngine = engine
        inputNode = input
        active = true
      } catch {
        if tapInstalled {
          localInputNode?.removeTap(onBus: 0)
        }
        localEngine?.stop()
        localProcessor?.abort()
        processor = nil
        audioEngine = nil
        inputNode = nil
        active = false
        isRecording.set(false)
        isPaused.set(false)
        isInterrupted.set(false)
        deactivateAudioSessionLocked()
        throw error
      }
    }
  }

  func beginDelivering() {
    let proc: AudioProcessor? = withLifecycleLock {
      return active ? processor : nil
    }
    proc?.emitStarted()
    withLifecycleLock {
      if active {
        isRecording.set(true)
      }
    }
  }

  func abortBeforeStart() {
    let proc: AudioProcessor? = withLifecycleLock {
      active = false
      isRecording.set(false)
      isPaused.set(false)
      isInterrupted.set(false)
      inputNode?.removeTap(onBus: 0)
      audioEngine?.stop()
      audioEngine = nil
      inputNode = nil
      deactivateAudioSessionLocked()
      let current = processor
      processor = nil
      return current
    }
    proc?.abort()
  }

  @discardableResult
  func stop(fatalError: Error? = nil) -> Bool {
    let proc: AudioProcessor? = withLifecycleLock {
      guard active else {
        return nil
      }

      active = false
      isRecording.set(false)
      inputNode?.removeTap(onBus: 0)
      audioEngine?.stop()
      audioEngine = nil
      inputNode = nil
      isPaused.set(false)
      isInterrupted.set(false)
      deactivateAudioSessionLocked()

      let current = processor
      processor = nil
      return current
    }

    guard let activeProcessor = proc else {
      return false
    }

    if let error = fatalError {
      onError?(error, true)
    }

    activeProcessor.flushAndStop()
    return true
  }

  func pause() {
    isPaused.set(true)
  }

  private func resumeEngineAfterInterruptionLocked() throws {
    try AVAudioSession.sharedInstance().setActive(true)
    audioSessionActivated = true
    if let engine = audioEngine, !engine.isRunning {
      try engine.start()
    }
    isInterrupted.set(false)
  }

  func resume() {
    var resumeError: Error?
    withLifecycleLock {
      if active, isInterrupted.get() {
        do {
          try resumeEngineAfterInterruptionLocked()
        } catch {
          resumeError = error
          return
        }
      }
      isPaused.set(false)
    }

    if let error = resumeError {
      stop(fatalError: error)
    }
  }

  func setOnAudioChunk(_ callback: @escaping ([EncodedFrame], Double, Int, Double, Int) -> Void) {
    self.onAudioChunk = callback
  }

  func setOnStarted(_ callback: @escaping (_ timestamp: Double, _ sampleRate: Int, _ channels: Int, _ bitrate: Int, _ frameSize: Double, _ preSkip: Int) -> Void) {
    self.onStarted = callback
  }

  func setOnEnd(_ callback: @escaping (_ timestamp: Double, _ totalDuration: Double, _ totalPackets: Int, _ totalFrames: Int) -> Void) {
    self.onEnd = callback
  }

  func setOnAmplitude(_ callback: @escaping (Float, Float, Double) -> Void) {
    self.onAmplitude = callback
  }

  func setOnError(_ callback: @escaping (Error, Bool) -> Void) {
    self.onError = callback
  }

  private func onTapBuffer(
    _ buffer: AVAudioPCMBuffer,
    converter: AVAudioConverter,
    processor: AudioProcessor
  ) {
    guard isRecording.get(), !isPaused.get(), !isInterrupted.get() else { return }
    guard buffer.frameLength > 0, buffer.format.sampleRate > 0 else { return }

    let sampleRateRatio = Double(config.sampleRate) / buffer.format.sampleRate
    let outputFrameCapacity = max(
      1,
      AVAudioFrameCount(ceil(Double(buffer.frameLength) * sampleRateRatio))
    )

    guard let convertedBuffer = AVAudioPCMBuffer(
      pcmFormat: converter.outputFormat,
      frameCapacity: outputFrameCapacity
    ) else { return }

    var error: NSError?
    var inputConsumed = false
    let inputBlock: AVAudioConverterInputBlock = { _, outStatus in
      if inputConsumed {
        outStatus.pointee = .noDataNow
        return nil
      }
      inputConsumed = true
      outStatus.pointee = .haveData
      return buffer
    }

    let status = converter.convert(to: convertedBuffer, error: &error, withInputFrom: inputBlock)
    if status == .error || convertedBuffer.frameLength == 0 {
      return
    }

    guard let channelData = convertedBuffer.int16ChannelData else { return }

    let sampleCount = Int(convertedBuffer.frameLength) * Int(convertedBuffer.format.channelCount)
    let samples = Array(UnsafeBufferPointer(start: channelData[0], count: sampleCount))
    processor.pushSamples(samples)
  }

  private func configureAudioSessionLocked() throws {
    let audioSession = AVAudioSession.sharedInstance()

    let sessionConfig = config.iosAudioSession
    let category = Self.mapCategory(sessionConfig?.category)
    let mode = Self.mapMode(sessionConfig?.mode)
    let options = Self.mapOptions(sessionConfig?.options)

    do {
      try audioSession.setCategory(category, mode: mode, options: options)
    } catch {
      try audioSession.setCategory(.record, mode: .measurement, options: [])
    }

    try? audioSession.setPreferredSampleRate(Double(config.sampleRate))
    try? audioSession.setPreferredIOBufferDuration(config.frameSize / 1000.0)

    try audioSession.setActive(true)
    audioSessionActivated = true
  }

  private func deactivateAudioSessionLocked() {
    guard audioSessionActivated else { return }
    audioSessionActivated = false
    try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
  }

  private static func mapCategory(_ value: String?) -> AVAudioSession.Category {
    guard let value = value else { return .record }
    switch value {
    case "record":          return .record
    case "playAndRecord":   return .playAndRecord
    case "playback":        return .playback
    case "ambient":         return .ambient
    default:                return .record
    }
  }

  private static func mapMode(_ value: String?) -> AVAudioSession.Mode {
    guard let value = value else { return .measurement }
    switch value {
    case "default":         return .default
    case "voiceChat":       return .voiceChat
    case "measurement":     return .measurement
    case "spokenAudio":     return .spokenAudio
    default:                return .measurement
    }
  }

  private static func mapOptions(_ values: [String]?) -> AVAudioSession.CategoryOptions {
    guard let values = values else { return [] }
    var options: AVAudioSession.CategoryOptions = []
    for value in values {
      switch value {
      case "mixWithOthers":       options.insert(.mixWithOthers)
      case "defaultToSpeaker":    options.insert(.defaultToSpeaker)
      case "allowBluetooth":      options.insert(.allowBluetooth)
      case "allowAirPlay":        options.insert(.allowAirPlay)
      case "allowBluetoothA2DP":  options.insert(.allowBluetoothA2DP)
      default:                    break
      }
    }
    return options
  }

  @objc private func handleInterruption(_ notification: Notification) {
    guard let userInfo = notification.userInfo,
          let typeValue = userInfo[AVAudioSessionInterruptionTypeKey] as? UInt,
          let type = AVAudioSession.InterruptionType(rawValue: typeValue) else {
      return
    }

    var resumeError: Error?

    withLifecycleLock {
      guard active else { return }

      switch type {
      case .began:
        isInterrupted.set(true)

      case .ended:
        if let optionsValue = userInfo[AVAudioSessionInterruptionOptionKey] as? UInt {
          let options = AVAudioSession.InterruptionOptions(rawValue: optionsValue)
          if options.contains(.shouldResume) {
            do {
              try resumeEngineAfterInterruptionLocked()
            } catch {
              resumeError = error
            }
          }
        }

      @unknown default:
        break
      }
    }

    if let error = resumeError {
      stop(fatalError: error)
    }
  }

  deinit {
    NotificationCenter.default.removeObserver(self)
    stop()
  }
}
