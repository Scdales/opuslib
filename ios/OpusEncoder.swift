import Foundation

class OpusEncoder {
  static let supportedSampleRates: Set<Int> = [8000, 12000, 16000, 24000, 48000]
  static let supportedFrameSizesMs: Set<Double> = [2.5, 5.0, 10.0, 20.0, 40.0, 60.0]
  static let minBitrate = 500
  static let maxBitrate = 512000
  static let maxFramesPerCallback = 1000
  static let maxDredDurationMs = 1000

  private var encoder: OpaquePointer?
  private let sampleRate: Int
  private let channels: Int
  private let bitrate: Int
  private let frameSize: Int
  private let maxPacketSize = 4000
  private(set) var preSkip: Int = 0

  @discardableResult
  static func validateConfig(
    sampleRate: Int,
    channels: Int,
    bitrate: Int,
    frameSizeMs: Double,
    dredDurationMs: Int
  ) throws -> Int32 {
    guard channels == 1 else {
      throw AudioStreamException(
        code: "INVALID_AUDIO_CONFIG",
        message: "Unsupported channel count \(channels). Only mono (1 channel) is supported."
      )
    }

    guard supportedSampleRates.contains(sampleRate) else {
      throw AudioStreamException(
        code: "INVALID_AUDIO_CONFIG",
        message: "Unsupported sample rate \(sampleRate). Supported rates: 8000, 12000, 16000, 24000, 48000."
      )
    }

    guard supportedFrameSizesMs.contains(frameSizeMs) else {
      throw AudioStreamException(
        code: "INVALID_AUDIO_CONFIG",
        message: "Unsupported frame size \(frameSizeMs)ms. Supported sizes: 2.5, 5, 10, 20, 40, 60."
      )
    }

    guard bitrate >= minBitrate && bitrate <= maxBitrate else {
      throw AudioStreamException(
        code: "INVALID_AUDIO_CONFIG",
        message: "Bitrate \(bitrate) out of range (\(minBitrate)-\(maxBitrate))."
      )
    }

    guard dredDurationMs >= 0 && dredDurationMs <= maxDredDurationMs,
          let dredDurationInt32 = Int32(exactly: dredDurationMs) else {
      throw AudioStreamException(
        code: "INVALID_AUDIO_CONFIG",
        message: "dredDuration \(dredDurationMs) out of range (0-\(maxDredDurationMs))."
      )
    }

    return dredDurationInt32
  }

  init(
    sampleRate: Int,
    channels: Int,
    bitrate: Int,
    frameSizeMs: Double,
    dredDurationMs: Int = 0,
    vbr: Bool = true,
    complexity: Int = 10,
    inbandFec: Bool = false,
    dtx: Bool = false
  ) throws {
    let dredDurationInt32 = try Self.validateConfig(
      sampleRate: sampleRate,
      channels: channels,
      bitrate: bitrate,
      frameSizeMs: frameSizeMs,
      dredDurationMs: dredDurationMs
    )

    self.sampleRate = sampleRate
    self.channels = channels
    self.bitrate = bitrate
    self.frameSize = Int((Double(sampleRate) * frameSizeMs / 1000.0).rounded())

    var error: Int32 = 0
    guard let encoder = opus_encoder_create(
      Int32(sampleRate),
      Int32(channels),
      OPUS_APPLICATION_VOIP,
      &error
    ), error == OPUS_OK else {
      throw AudioStreamException(
        code: "OPUS_ENCODING_ERROR",
        message: "Failed to create Opus encoder (error \(error))"
      )
    }

    self.encoder = encoder
    let encoderPtr = UnsafeMutableRawPointer(encoder)

    let bitrateResult = Int32(OpusCtlHelpers.setBitrate(encoderPtr, bitrate: Int32(bitrate)))
    if bitrateResult != OPUS_OK {
      opus_encoder_destroy(encoder)
      self.encoder = nil
      throw AudioStreamException(
        code: "INVALID_AUDIO_CONFIG",
        message: "Failed to set Opus bitrate \(bitrate) (error \(bitrateResult))"
      )
    }

    _ = OpusCtlHelpers.setVbr(encoderPtr, vbr: vbr ? 1 : 0)
    _ = OpusCtlHelpers.setComplexity(encoderPtr, complexity: Int32(complexity))
    _ = OpusCtlHelpers.setInbandFec(encoderPtr, fec: inbandFec ? 1 : 0)
    _ = OpusCtlHelpers.setDtx(encoderPtr, dtx: dtx ? 1 : 0)

    var lookahead: Int32 = 0
    if Int32(OpusCtlHelpers.getLookahead(encoderPtr, lookahead: &lookahead)) == OPUS_OK {
      self.preSkip = Int(lookahead)
    }

    if dredDurationInt32 > 0 {
      let dredResult = Int32(OpusCtlHelpers.setDredDuration(encoderPtr, durationMs: dredDurationInt32))
      #if DEBUG
      if dredResult != OPUS_OK {
        print("[OpusEncoder] DRED requested (\(dredDurationMs)ms) but unavailable (error \(dredResult))")
      }
      #endif
    }
  }

  func encode(pcm: UnsafePointer<Int16>, sampleCount: Int) throws -> Data? {
    guard let encoder = encoder else {
      throw AudioStreamException(
        code: "OPUS_ENCODING_ERROR",
        message: "Opus encoder is not initialized"
      )
    }

    let expectedSamples = frameSize * channels
    guard sampleCount == expectedSamples else {
      throw AudioStreamException(
        code: "OPUS_ENCODING_ERROR",
        message: "Frame size mismatch: expected \(expectedSamples) samples, got \(sampleCount)"
      )
    }

    var outputBuffer = [UInt8](repeating: 0, count: maxPacketSize)

    let encodedBytes = opus_encode(
      encoder,
      pcm,
      Int32(frameSize),
      &outputBuffer,
      Int32(maxPacketSize)
    )

    if encodedBytes < 0 {
      throw AudioStreamException(
        code: "OPUS_ENCODING_ERROR",
        message: "Opus encoding failed (error \(encodedBytes))"
      )
    }

    if encodedBytes == 0 {
      return nil
    }

    return Data(outputBuffer.prefix(Int(encodedBytes)))
  }

  deinit {
    if let encoder = encoder {
      opus_encoder_destroy(encoder)
      self.encoder = nil
    }
  }
}
