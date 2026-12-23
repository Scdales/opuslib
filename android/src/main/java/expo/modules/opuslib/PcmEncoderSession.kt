package expo.modules.opuslib

import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.abs
import kotlin.math.log10
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sqrt

internal object AudioLevelMeter {
  fun computeMetrics(samples: ShortArray, offset: Int, length: Int): Pair<Float, Float> {
    if (length <= 0) return 0f to 0f
    var sumSquares = 0.0
    var maxAbs = 0.0
    for (i in offset until (offset + length)) {
      val normalized = abs(samples[i].toDouble()) / 32768.0
      sumSquares += normalized * normalized
      if (normalized > maxAbs) {
        maxAbs = normalized
      }
    }
    val rms = sqrt(sumSquares / length)
    return min(1.0, rms).toFloat() to min(1.0, maxAbs).toFloat()
  }

  fun computeAudioLevel(rms: Float): Float {
    val dB = 20.0 * log10(max(rms.toDouble(), 1e-10))
    val dbFloor = -35.0
    val dbCeiling = -6.0
    return max(0.0, min(1.0, (dB - dbFloor) / (dbCeiling - dbFloor))).toFloat()
  }

  fun computeAudioLevel(samples: ShortArray, offset: Int, length: Int): Float {
    val (rms, _) = computeMetrics(samples, offset, length)
    return computeAudioLevel(rms)
  }
}

class PcmEncoderSession(config: OpusEncoderConfigRecord) {
  private val lock = Any()
  private var opusEncoder: OpusEncoder?
  private var isClosed = false

  val sampleRate: Int
  val channels: Int
  val bitrate: Int
  val frameSizeMs: Double
  val samplesPerFrame: Int
  val preSkip: Int
  private val enableAudioLevel: Boolean

  private var pendingBuffer: ShortArray
  private val frameBuffer: ShortArray
  private var pendingStart = 0
  private var pendingEnd = 0

  init {
    val encoder = OpusEncoder(
      sampleRate = config.sampleRate,
      channels = config.channels,
      bitrate = config.bitrate,
      frameSizeMs = config.frameSize,
      dredDurationMs = 0
    )
    this.opusEncoder = encoder
    this.sampleRate = config.sampleRate
    this.channels = config.channels
    this.bitrate = config.bitrate
    this.frameSizeMs = config.frameSize
    this.samplesPerFrame = encoder.frameSize
    this.preSkip = encoder.preSkip
    this.enableAudioLevel = config.enableAudioLevel ?: false
    this.pendingBuffer = ShortArray(max(encoder.frameSize * 4, 1024))
    this.frameBuffer = ShortArray(encoder.frameSize)
  }

  fun encode(pcmBytes: ByteArray): List<Map<String, Any>> {
    synchronized(lock) {
      val encoder = opusEncoder
      if (isClosed || encoder == null) {
        throw AudioStreamException("ENCODER_CLOSED", "Opus encoder is already closed.")
      }

      if (pcmBytes.size % 2 != 0) {
        throw AudioStreamException(
          "INVALID_PCM_DATA",
          "PCM16 byte length must be even (2 bytes per sample), received ${pcmBytes.size}."
        )
      }

      if (pcmBytes.isEmpty()) {
        return emptyList()
      }

      val sampleCount = pcmBytes.size / 2
      ensurePendingCapacity(sampleCount)
      ByteBuffer.wrap(pcmBytes).order(ByteOrder.LITTLE_ENDIAN).asShortBuffer()
        .get(pendingBuffer, pendingEnd, sampleCount)
      pendingEnd += sampleCount

      val results = drainCompleteFramesLocked(encoder)

      if (pendingStart == pendingEnd) {
        pendingStart = 0
        pendingEnd = 0
      }

      return results
    }
  }

  fun finish(): List<Map<String, Any>> {
    synchronized(lock) {
      try {
        val encoder = opusEncoder
        if (isClosed || encoder == null) {
          throw AudioStreamException("ENCODER_CLOSED", "Opus encoder is already closed.")
        }

        val results = drainCompleteFramesLocked(encoder)

        val remaining = availableSampleCount()
        if (remaining > 0) {
          val level: Float? = if (enableAudioLevel) {
            AudioLevelMeter.computeAudioLevel(pendingBuffer, pendingStart, remaining)
          } else null

          System.arraycopy(pendingBuffer, pendingStart, frameBuffer, 0, remaining)
          frameBuffer.fill(0, remaining, samplesPerFrame)
          pendingStart = 0
          pendingEnd = 0

          encodeFrameMap(encoder, frameBuffer, level)?.let { results.add(it) }
        }

        return results
      } finally {
        closeLocked()
      }
    }
  }

  fun cancel() {
    synchronized(lock) {
      closeLocked()
    }
  }

  private fun drainCompleteFramesLocked(encoder: OpusEncoder): MutableList<Map<String, Any>> {
    val results = mutableListOf<Map<String, Any>>()
    while (availableSampleCount() >= samplesPerFrame) {
      System.arraycopy(pendingBuffer, pendingStart, frameBuffer, 0, samplesPerFrame)
      pendingStart += samplesPerFrame

      val level: Float? = if (enableAudioLevel) {
        AudioLevelMeter.computeAudioLevel(frameBuffer, 0, samplesPerFrame)
      } else null

      encodeFrameMap(encoder, frameBuffer, level)?.let { results.add(it) }
    }
    return results
  }

  private fun encodeFrameMap(
    encoder: OpusEncoder,
    frameData: ShortArray,
    level: Float?
  ): Map<String, Any>? {
    val opusData = encodeFrame(encoder, frameData)
    if (opusData == null || opusData.isEmpty()) {
      return null
    }
    val frame = mutableMapOf<String, Any>("data" to opusData)
    if (level != null) {
      frame["audioLevel"] = level
    }
    return frame
  }

  private fun closeLocked() {
    isClosed = true
    opusEncoder?.destroy()
    opusEncoder = null
    pendingBuffer = ShortArray(0)
    pendingStart = 0
    pendingEnd = 0
  }

  private fun availableSampleCount(): Int = pendingEnd - pendingStart

  private fun ensurePendingCapacity(incomingCount: Int) {
    val available = availableSampleCount()
    val needed = available + incomingCount
    if (needed > pendingBuffer.size) {
      val newCapacity = max(pendingBuffer.size * 2, needed)
      val grown = ShortArray(newCapacity)
      if (available > 0) {
        System.arraycopy(pendingBuffer, pendingStart, grown, 0, available)
      }
      pendingBuffer = grown
      pendingStart = 0
      pendingEnd = available
    } else if (pendingEnd + incomingCount > pendingBuffer.size) {
      if (available > 0) {
        System.arraycopy(pendingBuffer, pendingStart, pendingBuffer, 0, available)
      }
      pendingStart = 0
      pendingEnd = available
    }
  }

  private fun encodeFrame(encoder: OpusEncoder, frameData: ShortArray): ByteArray? {
    return try {
      encoder.encode(frameData, samplesPerFrame)
    } catch (e: AudioStreamException) {
      throw e
    } catch (e: Exception) {
      throw AudioStreamException("OPUS_ENCODING_ERROR", e.message ?: "Opus encoding failed")
    }
  }
}
