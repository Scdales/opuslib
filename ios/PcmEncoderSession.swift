import Foundation

enum AudioLevelMeter {
  static func computeMetrics(_ samples: ArraySlice<Int16>) -> (rms: Float, peak: Float) {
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

  static func computeAudioLevel(rms: Float) -> Float {
    let dB = 20.0 * log10(max(Double(rms), 1e-10))
    let dbFloor = -35.0
    let dbCeiling = -6.0
    return Float(max(0.0, min(1.0, (dB - dbFloor) / (dbCeiling - dbFloor))))
  }

  static func computeAudioLevel(_ samples: ArraySlice<Int16>) -> Float {
    return computeAudioLevel(rms: computeMetrics(samples).rms)
  }
}

final class PcmEncoderSession {
  private let lock = NSLock()
  private var opusEncoder: OpusEncoder?
  private var pendingSamples: [Int16] = []
  private var pendingReadOffset: Int = 0
  private var isClosed = false

  let sampleRate: Int
  let channels: Int
  let bitrate: Int
  let frameSizeMs: Double
  let samplesPerFrame: Int
  let preSkip: Int
  private let enableAudioLevel: Bool

  init(config: OpusEncoderConfigRecord) throws {
    let encoder = try OpusEncoder(
      sampleRate: config.sampleRate,
      channels: config.channels,
      bitrate: config.bitrate,
      frameSizeMs: config.frameSize,
      dredDurationMs: 0
    )

    self.opusEncoder = encoder
    self.sampleRate = config.sampleRate
    self.channels = config.channels
    self.bitrate = config.bitrate
    self.frameSizeMs = config.frameSize
    self.samplesPerFrame = Int((Double(config.sampleRate) * config.frameSize / 1000.0).rounded())
    self.preSkip = encoder.preSkip
    self.enableAudioLevel = config.enableAudioLevel ?? false
  }

  func encode(pcmBytes: Data) throws -> [[String: Any]] {
    lock.lock()
    defer { lock.unlock() }

    guard !isClosed, let encoder = opusEncoder else {
      throw AudioStreamException(
        code: "ENCODER_CLOSED",
        message: "Opus encoder is already closed."
      )
    }

    guard pcmBytes.count % 2 == 0 else {
      throw AudioStreamException(
        code: "INVALID_PCM_DATA",
        message: "PCM16 byte length must be even (2 bytes per sample), received \(pcmBytes.count)."
      )
    }

    if pcmBytes.isEmpty {
      return []
    }

    let sampleCount = pcmBytes.count / 2
    pendingSamples.reserveCapacity(pendingSamples.count + sampleCount)
    pcmBytes.withUnsafeBytes { raw in
      guard let base = raw.baseAddress?.assumingMemoryBound(to: UInt8.self) else { return }
      for i in 0..<sampleCount {
        let lo = UInt16(base[i * 2])
        let hi = UInt16(base[i * 2 + 1])
        pendingSamples.append(Int16(bitPattern: lo | (hi << 8)))
      }
    }

    let results = try drainCompleteFramesLocked(with: encoder)
    compactIfNeeded()
    return results
  }

  func finish() throws -> [[String: Any]] {
    lock.lock()
    defer {
      closeLocked()
      lock.unlock()
    }

    guard !isClosed, let encoder = opusEncoder else {
      throw AudioStreamException(
        code: "ENCODER_CLOSED",
        message: "Opus encoder is already closed."
      )
    }

    var results = try drainCompleteFramesLocked(with: encoder)

    let remainingCount = pendingSamples.count - pendingReadOffset
    if remainingCount > 0 {
      let remainingSlice = pendingSamples[pendingReadOffset..<pendingSamples.count]
      var padded = [Int16](repeating: 0, count: samplesPerFrame)
      padded.replaceSubrange(0..<remainingCount, with: remainingSlice)

      if let frameObj = try encodeFrameSlice(padded[...], levelSlice: remainingSlice, with: encoder) {
        results.append(frameObj)
      }
    }

    return results
  }

  func cancel() {
    lock.lock()
    defer { lock.unlock() }
    closeLocked()
  }

  private func drainCompleteFramesLocked(with encoder: OpusEncoder) throws -> [[String: Any]] {
    var results: [[String: Any]] = []
    while (pendingSamples.count - pendingReadOffset) >= samplesPerFrame {
      let frameSlice = pendingSamples[pendingReadOffset..<(pendingReadOffset + samplesPerFrame)]
      pendingReadOffset += samplesPerFrame

      if let frameObj = try encodeFrameSlice(frameSlice, levelSlice: frameSlice, with: encoder) {
        results.append(frameObj)
      }
    }
    return results
  }

  private func closeLocked() {
    isClosed = true
    opusEncoder = nil
    pendingSamples.removeAll()
    pendingReadOffset = 0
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

  private func encodeFrameSlice(
    _ frameSlice: ArraySlice<Int16>,
    levelSlice: ArraySlice<Int16>,
    with encoder: OpusEncoder
  ) throws -> [String: Any]? {
    let encoded: Data? = try frameSlice.withUnsafeBufferPointer { bufferPointer in
      guard let baseAddress = bufferPointer.baseAddress else { return nil }
      return try encoder.encode(pcm: baseAddress, sampleCount: samplesPerFrame)
    }

    guard let data = encoded, !data.isEmpty else {
      return nil
    }

    var frame: [String: Any] = ["data": data]
    if enableAudioLevel {
      frame["audioLevel"] = AudioLevelMeter.computeAudioLevel(levelSlice)
    }
    return frame
  }
}
