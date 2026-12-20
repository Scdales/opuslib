import Foundation

struct EncodedFrame {
  let data: Data
  let audioLevel: Float?
}

class AudioProcessor {
  private let queue = DispatchQueue(label: "com.opuslib.encoding", qos: .userInitiated)

  private var opusEncoder: OpusEncoder?
  private var pendingSamples: [Int16] = []
  private var pendingReadOffset: Int = 0
  private let samplesPerFrame: Int
  private let framesPerPacket: Int
  private var packetFrames: [EncodedFrame] = []
  private var sequenceNumber: Int = 0
  private var totalFrames: Int = 0
  private var startTime: Double = 0
  private var lastAmplitudeTime: Double = 0

  private let enableAudioLevel: Bool
  private let enableAmplitudeEvents: Bool
  private let amplitudeEventInterval: Double

  private var pcmFileHandle: FileHandle?

  private var onAudioChunk: (([EncodedFrame], Double, Int, Double, Int) -> Void)?
  private var onStarted: ((_ timestamp: Double, _ sampleRate: Int, _ channels: Int, _ bitrate: Int, _ frameSize: Double, _ preSkip: Int) -> Void)?
  private var onEnd: ((_ timestamp: Double, _ totalDuration: Double, _ totalPackets: Int, _ totalFrames: Int) -> Void)?
  private var onAmplitude: ((Float, Float, Double) -> Void)?
  private var onError: ((Error) -> Void)?

  private let config: AudioConfig

  init(config: AudioConfig) {
    self.config = config
    self.samplesPerFrame = Int((Double(config.sampleRate) * config.frameSize / 1000.0).rounded())
    self.framesPerPacket = max(1, config.framesPerCallback ?? 1)
    self.enableAudioLevel = config.enableAudioLevel ?? false
    self.enableAmplitudeEvents = config.enableAmplitudeEvents ?? false
    let rawInterval = config.amplitudeEventInterval ?? 16.0
    self.amplitudeEventInterval = rawInterval.isFinite ? max(1.0, rawInterval) : 16.0
  }

  func prepare(debugFileURL: URL? = nil) throws {
    var initError: Error?
    queue.sync {
      do {
        self.opusEncoder = try OpusEncoder(
          sampleRate: self.config.sampleRate,
          channels: self.config.channels,
          bitrate: self.config.bitrate,
          frameSizeMs: self.config.frameSize,
          dredDurationMs: self.config.dredDuration ?? 0
        )
      } catch {
        initError = error
        return
      }

      if let url = debugFileURL {
        FileManager.default.createFile(atPath: url.path, contents: nil, attributes: nil)
        self.pcmFileHandle = try? FileHandle(forWritingTo: url)
      }
    }

    if let error = initError {
      throw error
    }
  }

  func emitStarted() {
    queue.sync {
      guard let encoder = self.opusEncoder else { return }
      self.startTime = Date().timeIntervalSince1970 * 1000
      self.lastAmplitudeTime = 0
      self.onStarted?(
        self.startTime,
        self.config.sampleRate,
        self.config.channels,
        self.config.bitrate,
        self.config.frameSize,
        encoder.preSkip
      )
    }
  }

  func pushSamples(_ samples: [Int16]) {
    guard !samples.isEmpty else { return }
    queue.async { [weak self] in
      guard let self = self, self.opusEncoder != nil else { return }
      self.pendingSamples.append(contentsOf: samples)
      self.processFrames()
    }
  }

  func flushAndStop() {
    queue.sync {
      self.flushRemainingFrames()

      let stopTime = Date().timeIntervalSince1970 * 1000
      let totalDuration = self.startTime > 0 ? max(0, stopTime - self.startTime) : 0
      self.onEnd?(stopTime, totalDuration, self.sequenceNumber, self.totalFrames)

      self.cleanupLocked()
    }
  }

  func abort() {
    queue.sync {
      self.cleanupLocked()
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

  func setOnError(_ callback: @escaping (Error) -> Void) {
    self.onError = callback
  }

  private func cleanupLocked() {
    self.opusEncoder = nil
    self.pendingSamples.removeAll()
    self.pendingReadOffset = 0
    self.packetFrames.removeAll()
    try? self.pcmFileHandle?.close()
    self.pcmFileHandle = nil
  }

  private func availableSampleCount() -> Int {
    return pendingSamples.count - pendingReadOffset
  }

  private func compactIfNeeded() {
    if pendingReadOffset == pendingSamples.count {
      pendingSamples.removeAll(keepingCapacity: true)
      pendingReadOffset = 0
    } else if pendingReadOffset >= samplesPerFrame * 4 {
      pendingSamples.removeFirst(pendingReadOffset)
      pendingReadOffset = 0
    }
  }

  private func computeMetrics(_ samples: ArraySlice<Int16>) -> (rms: Float, peak: Float) {
    guard !samples.isEmpty else { return (0, 0) }
    var sumSquares: Double = 0.0
    var maxAbs: Double = 0.0
    for sample in samples {
      let normalized = abs(Double(sample)) / 32768.0
      sumSquares += normalized * normalized
      if normalized > maxAbs {
        maxAbs = normalized
      }
    }
    let rms = sqrt(sumSquares / Double(samples.count))
    return (Float(min(1.0, rms)), Float(min(1.0, maxAbs)))
  }

  private func computeAudioLevel(rms: Float) -> Float {
    let dB = 20.0 * log10(max(Double(rms), 1e-10))
    let dbFloor = -35.0
    let dbCeiling = -6.0
    return Float(max(0.0, min(1.0, (dB - dbFloor) / (dbCeiling - dbFloor))))
  }

  private func maybeEmitAmplitude(rms: Float, peak: Float, timestampMs: Double) {
    guard enableAmplitudeEvents else { return }
    if lastAmplitudeTime == 0 || (timestampMs - lastAmplitudeTime) >= amplitudeEventInterval {
      lastAmplitudeTime = timestampMs
      onAmplitude?(rms, peak, timestampMs)
    }
  }

  private func encodeFrame(_ frameSlice: ArraySlice<Int16>, with encoder: OpusEncoder) -> Data? {
    do {
      return try frameSlice.withUnsafeBufferPointer { bufferPointer in
        guard let baseAddress = bufferPointer.baseAddress else { return nil }
        return try encoder.encode(pcm: baseAddress, sampleCount: samplesPerFrame)
      }
    } catch {
      onError?(error)
      return nil
    }
  }

  private func writeDebugPCM(_ frameSlice: ArraySlice<Int16>) {
    guard let fileHandle = pcmFileHandle else { return }
    let writeFailed: Bool = frameSlice.withUnsafeBufferPointer { ptr in
      guard let baseAddress = ptr.baseAddress else { return false }
      let data = Data(bytes: baseAddress, count: frameSlice.count * MemoryLayout<Int16>.size)
      do {
        try fileHandle.write(contentsOf: data)
        return false
      } catch {
        return true
      }
    }
    if writeFailed {
      try? pcmFileHandle?.close()
      pcmFileHandle = nil
    }
  }

  private func emitCurrentBatch(timestampMs: Double) {
    guard !packetFrames.isEmpty else { return }
    let frameCount = packetFrames.count
    let duration = Double(frameCount) * config.frameSize
    onAudioChunk?(packetFrames, timestampMs, sequenceNumber, duration, frameCount)
    sequenceNumber += 1
    packetFrames.removeAll(keepingCapacity: true)
  }

  private func processFrames() {
    guard let opusEncoder = opusEncoder else { return }

    while availableSampleCount() >= samplesPerFrame {
      let frameSlice = pendingSamples[pendingReadOffset..<(pendingReadOffset + samplesPerFrame)]
      pendingReadOffset += samplesPerFrame

      writeDebugPCM(frameSlice)

      guard let opusData = encodeFrame(frameSlice, with: opusEncoder), !opusData.isEmpty else {
        continue
      }

      let nowMs = Date().timeIntervalSince1970 * 1000
      var frameLevel: Float? = nil
      if enableAudioLevel || enableAmplitudeEvents {
        let metrics = computeMetrics(frameSlice)
        if enableAudioLevel {
          frameLevel = computeAudioLevel(rms: metrics.rms)
        }
        maybeEmitAmplitude(rms: metrics.rms, peak: metrics.peak, timestampMs: nowMs)
      }

      packetFrames.append(EncodedFrame(data: opusData, audioLevel: frameLevel))
      totalFrames += 1

      if packetFrames.count >= framesPerPacket {
        emitCurrentBatch(timestampMs: nowMs)
      }
    }

    compactIfNeeded()
  }

  private func flushRemainingFrames() {
    processFrames()
    guard let opusEncoder = opusEncoder else { return }

    let remainingCount = availableSampleCount()
    if remainingCount > 0 {
      let remainingSlice = pendingSamples[pendingReadOffset..<pendingSamples.count]
      let level: Float? = enableAudioLevel ? computeAudioLevel(rms: computeMetrics(remainingSlice).rms) : nil

      var padded = [Int16](repeating: 0, count: samplesPerFrame)
      padded.replaceSubrange(0..<remainingCount, with: remainingSlice)

      if let opusData = encodeFrame(padded[...], with: opusEncoder), !opusData.isEmpty {
        packetFrames.append(EncodedFrame(data: opusData, audioLevel: level))
        totalFrames += 1
      }

      pendingSamples.removeAll()
      pendingReadOffset = 0
    }

    emitCurrentBatch(timestampMs: Date().timeIntervalSince1970 * 1000)
  }
}
