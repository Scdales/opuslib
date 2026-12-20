package expo.modules.opuslib

import kotlin.math.roundToInt

class OpusEncoder(
  private val sampleRate: Int,
  private val channels: Int,
  private val bitrate: Int,
  frameSizeMs: Double,
  dredDurationMs: Int = 0
) {
  companion object {
    val SUPPORTED_SAMPLE_RATES = setOf(8000, 12000, 16000, 24000, 48000)
    val SUPPORTED_FRAME_SIZES_MS = setOf(2.5, 5.0, 10.0, 20.0, 40.0, 60.0)
    const val MIN_BITRATE = 500
    const val MAX_BITRATE = 512000
    const val MAX_FRAMES_PER_CALLBACK = 1000
    const val MAX_DRED_DURATION_MS = 1000

    fun validateConfig(
      sampleRate: Int,
      channels: Int,
      bitrate: Int,
      frameSizeMs: Double,
      dredDurationMs: Int
    ) {
      if (channels != 1) {
        throw AudioStreamException(
          "INVALID_AUDIO_CONFIG",
          "Unsupported channel count $channels. Only mono (1 channel) is supported."
        )
      }
      if (sampleRate !in SUPPORTED_SAMPLE_RATES) {
        throw AudioStreamException(
          "INVALID_AUDIO_CONFIG",
          "Unsupported sample rate $sampleRate. Supported rates: 8000, 12000, 16000, 24000, 48000."
        )
      }
      if (frameSizeMs !in SUPPORTED_FRAME_SIZES_MS) {
        throw AudioStreamException(
          "INVALID_AUDIO_CONFIG",
          "Unsupported frame size ${frameSizeMs}ms. Supported sizes: 2.5, 5, 10, 20, 40, 60."
        )
      }
      if (bitrate < MIN_BITRATE || bitrate > MAX_BITRATE) {
        throw AudioStreamException(
          "INVALID_AUDIO_CONFIG",
          "Bitrate $bitrate out of range ($MIN_BITRATE-$MAX_BITRATE)."
        )
      }
      if (dredDurationMs < 0 || dredDurationMs > MAX_DRED_DURATION_MS) {
        throw AudioStreamException(
          "INVALID_AUDIO_CONFIG",
          "dredDuration $dredDurationMs out of range (0-$MAX_DRED_DURATION_MS)."
        )
      }
    }

    init {
      System.loadLibrary("opuslib-jni")
    }
  }

  val frameSize: Int = (sampleRate * frameSizeMs / 1000.0).roundToInt()
  private var encoderPtr: Long = 0

  var preSkip: Int = 0
    private set

  init {
    validateConfig(sampleRate, channels, bitrate, frameSizeMs, dredDurationMs)

    encoderPtr = nativeCreate(sampleRate, channels, bitrate, dredDurationMs)
    if (encoderPtr == 0L) {
      throw AudioStreamException("OPUS_ENCODING_ERROR", "Failed to create Opus encoder")
    }

    preSkip = nativeGetLookahead(encoderPtr)
  }

  fun encode(pcm: ShortArray, frameSize: Int): ByteArray? {
    if (encoderPtr == 0L) {
      throw AudioStreamException("OPUS_ENCODING_ERROR", "Encoder not initialized")
    }

    if (frameSize != this.frameSize || pcm.size < frameSize * channels) {
      throw IllegalArgumentException(
        "Frame size mismatch: expected ${this.frameSize * channels} samples, got ${pcm.size} (frameSize=$frameSize)"
      )
    }

    return nativeEncode(encoderPtr, pcm, frameSize, channels)
  }

  fun destroy() {
    if (encoderPtr != 0L) {
      nativeDestroy(encoderPtr)
      encoderPtr = 0
    }
  }

  private external fun nativeCreate(
    sampleRate: Int,
    channels: Int,
    bitrate: Int,
    dredDurationMs: Int
  ): Long

  private external fun nativeEncode(
    encoderPtr: Long,
    pcm: ShortArray,
    frameSize: Int,
    channels: Int
  ): ByteArray?

  private external fun nativeDestroy(encoderPtr: Long)

  private external fun nativeGetLookahead(encoderPtr: Long): Int
}
