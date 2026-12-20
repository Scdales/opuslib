package expo.modules.opuslib

import android.os.Handler
import android.os.HandlerThread
import java.io.File
import java.io.FileOutputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlin.math.abs
import kotlin.math.log10
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.sqrt

data class EncodedFrame(
  val data: ByteArray,
  val audioLevel: Float?
)

class AudioProcessor(private val config: AudioConfig) {
  companion object {
    private const val SYNC_TIMEOUT_MS = 2000L
  }

  private var handlerThread: HandlerThread? = null
  @Volatile
  private var handler: Handler? = null

  private var opusEncoder: OpusEncoder? = null
  private val samplesPerFrame: Int = (config.sampleRate * config.frameSize / 1000.0).roundToInt()
  private val framesPerPacket: Int = max(1, config.framesPerCallback ?: 1)
  private var pendingBuffer = ShortArray(max(samplesPerFrame * 4, 1024))
  private val frameBuffer = ShortArray(samplesPerFrame)
  private val debugPcmBytes = ByteArray(samplesPerFrame * 2)
  private var pendingStart = 0
  private var pendingEnd = 0
  private val packetFrames = mutableListOf<EncodedFrame>()
  private var sequenceNumber: Int = 0
  private var totalFrames: Int = 0
  private var startTime: Double = 0.0
  private var lastAmplitudeTime: Double = 0.0

  private val enableAudioLevel: Boolean = config.enableAudioLevel ?: false
  private val enableAmplitudeEvents: Boolean = config.enableAmplitudeEvents ?: false
  private val amplitudeEventInterval: Double = run {
    val raw = config.amplitudeEventInterval ?: 16.0
    if (raw.isFinite()) max(1.0, raw) else 16.0
  }

  private var pcmFileOutputStream: FileOutputStream? = null

  private var onAudioChunk: ((List<EncodedFrame>, Double, Int, Double, Int) -> Unit)? = null
  private var onStarted: ((timestamp: Double, sampleRate: Int, channels: Int, bitrate: Int, frameSize: Double, preSkip: Int) -> Unit)? = null
  private var onEnd: ((timestamp: Double, totalDuration: Double, totalPackets: Int, totalFrames: Int) -> Unit)? = null
  private var onAmplitude: ((Float, Float, Double) -> Unit)? = null
  private var onError: ((Exception) -> Unit)? = null

  private fun postAndAwait(block: () -> Unit): Boolean {
    val h = handler ?: return false
    val latch = CountDownLatch(1)
    val posted = h.post {
      try {
        block()
      } finally {
        latch.countDown()
      }
    }
    if (!posted) {
      return false
    }
    return try {
      latch.await(SYNC_TIMEOUT_MS, TimeUnit.MILLISECONDS)
    } catch (_: InterruptedException) {
      Thread.currentThread().interrupt()
      false
    }
  }

  fun prepare(debugFile: File? = null) {
    val thread = HandlerThread("OpusEncodingThread").apply { start() }
    val h = Handler(thread.looper)
    handlerThread = thread
    handler = h

    var initError: Throwable? = null
    val completed = postAndAwait {
      try {
        opusEncoder = OpusEncoder(
          sampleRate = config.sampleRate,
          channels = config.channels,
          bitrate = config.bitrate,
          frameSizeMs = config.frameSize,
          dredDurationMs = config.dredDuration ?: 0
        )
        if (debugFile != null) {
          pcmFileOutputStream = FileOutputStream(debugFile)
        }
      } catch (t: Throwable) {
        initError = t
      }
    }

    if (!completed && initError == null) {
      initError = AudioStreamException("OPUS_ENCODING_ERROR", "Encoder thread failed to initialize")
    }

    initError?.let { error ->
      abort()
      throw error
    }
  }

  fun emitStarted() {
    postAndAwait {
      val encoder = opusEncoder ?: return@postAndAwait
      startTime = System.currentTimeMillis().toDouble()
      lastAmplitudeTime = 0.0
      onStarted?.invoke(
        startTime,
        config.sampleRate,
        config.channels,
        config.bitrate,
        config.frameSize,
        encoder.preSkip
      )
    }
  }

  fun pushSamples(samples: ShortArray, count: Int) {
    if (count <= 0) return
    val buf = samples.copyOf(count)
    handler?.post {
      if (opusEncoder == null) return@post
      appendPending(buf)
      processFrames()
    }
  }

  fun flushAndStop() {
    postAndAwait {
      try {
        flushRemainingFrames()

        val stopTime = System.currentTimeMillis().toDouble()
        val totalDuration = if (startTime > 0.0) max(0.0, stopTime - startTime) else 0.0
        onEnd?.invoke(stopTime, totalDuration, sequenceNumber, totalFrames)
      } finally {
        cleanupEncoderResources()
      }
    }

    quitThread()
  }

  fun abort() {
    postAndAwait {
      cleanupEncoderResources()
    }

    quitThread()
  }

  fun setOnAudioChunk(callback: (List<EncodedFrame>, Double, Int, Double, Int) -> Unit) {
    this.onAudioChunk = callback
  }

  fun setOnStarted(callback: (timestamp: Double, sampleRate: Int, channels: Int, bitrate: Int, frameSize: Double, preSkip: Int) -> Unit) {
    this.onStarted = callback
  }

  fun setOnEnd(callback: (timestamp: Double, totalDuration: Double, totalPackets: Int, totalFrames: Int) -> Unit) {
    this.onEnd = callback
  }

  fun setOnAmplitude(callback: (Float, Float, Double) -> Unit) {
    this.onAmplitude = callback
  }

  fun setOnError(callback: (Exception) -> Unit) {
    this.onError = callback
  }

  private fun cleanupEncoderResources() {
    opusEncoder?.destroy()
    opusEncoder = null
    pendingStart = 0
    pendingEnd = 0
    packetFrames.clear()
    try {
      pcmFileOutputStream?.close()
    } catch (_: Exception) {
    }
    pcmFileOutputStream = null
  }

  private fun quitThread() {
    handlerThread?.quitSafely()
    handlerThread = null
    handler = null
  }

  private fun availableSampleCount(): Int = pendingEnd - pendingStart

  private fun appendPending(samples: ShortArray) {
    val available = availableSampleCount()
    val needed = available + samples.size
    if (needed > pendingBuffer.size) {
      val newCapacity = max(pendingBuffer.size * 2, needed)
      val grown = ShortArray(newCapacity)
      if (available > 0) {
        System.arraycopy(pendingBuffer, pendingStart, grown, 0, available)
      }
      pendingBuffer = grown
      pendingStart = 0
      pendingEnd = available
    } else if (pendingEnd + samples.size > pendingBuffer.size) {
      if (available > 0) {
        System.arraycopy(pendingBuffer, pendingStart, pendingBuffer, 0, available)
      }
      pendingStart = 0
      pendingEnd = available
    }
    System.arraycopy(samples, 0, pendingBuffer, pendingEnd, samples.size)
    pendingEnd += samples.size
  }

  private fun computeMetrics(samples: ShortArray, offset: Int, length: Int): Pair<Float, Float> {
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

  private fun computeAudioLevel(rms: Float): Float {
    val dB = 20.0 * log10(max(rms.toDouble(), 1e-10))
    val dbFloor = -35.0
    val dbCeiling = -6.0
    return max(0.0, min(1.0, (dB - dbFloor) / (dbCeiling - dbFloor))).toFloat()
  }

  private fun maybeEmitAmplitude(rms: Float, peak: Float, timestampMs: Double) {
    if (!enableAmplitudeEvents) return
    if (lastAmplitudeTime == 0.0 || (timestampMs - lastAmplitudeTime) >= amplitudeEventInterval) {
      lastAmplitudeTime = timestampMs
      onAmplitude?.invoke(rms, peak, timestampMs)
    }
  }

  private fun writeDebugPCM(frameData: ShortArray) {
    val fos = pcmFileOutputStream ?: return
    try {
      ByteBuffer.wrap(debugPcmBytes).order(ByteOrder.LITTLE_ENDIAN).asShortBuffer().put(frameData)
      fos.write(debugPcmBytes)
    } catch (_: Exception) {
      try {
        fos.close()
      } catch (_: Exception) {
      }
      pcmFileOutputStream = null
    }
  }

  private fun emitCurrentBatch(timestampMs: Double) {
    if (packetFrames.isEmpty()) return
    val frameCount = packetFrames.size
    val duration = frameCount * config.frameSize
    onAudioChunk?.invoke(packetFrames.toList(), timestampMs, sequenceNumber, duration, frameCount)
    sequenceNumber++
    packetFrames.clear()
  }

  private fun encodeFrame(encoder: OpusEncoder, frameData: ShortArray): ByteArray? {
    return try {
      encoder.encode(frameData, samplesPerFrame)
    } catch (e: Exception) {
      onError?.invoke(
        if (e is AudioStreamException) e
        else AudioStreamException("OPUS_ENCODING_ERROR", e.message ?: "Opus encoding failed")
      )
      null
    }
  }

  private fun processFrames() {
    val encoder = opusEncoder ?: return

    while (availableSampleCount() >= samplesPerFrame) {
      System.arraycopy(pendingBuffer, pendingStart, frameBuffer, 0, samplesPerFrame)
      pendingStart += samplesPerFrame

      writeDebugPCM(frameBuffer)

      val opusData = encodeFrame(encoder, frameBuffer)
      if (opusData == null || opusData.isEmpty()) {
        continue
      }

      val nowMs = System.currentTimeMillis().toDouble()
      var frameLevel: Float? = null
      if (enableAudioLevel || enableAmplitudeEvents) {
        val (rms, peak) = computeMetrics(frameBuffer, 0, frameBuffer.size)
        if (enableAudioLevel) {
          frameLevel = computeAudioLevel(rms)
        }
        maybeEmitAmplitude(rms, peak, nowMs)
      }

      packetFrames.add(EncodedFrame(data = opusData, audioLevel = frameLevel))
      totalFrames++

      if (packetFrames.size >= framesPerPacket) {
        emitCurrentBatch(nowMs)
      }
    }

    if (pendingStart == pendingEnd) {
      pendingStart = 0
      pendingEnd = 0
    }
  }

  private fun flushRemainingFrames() {
    processFrames()
    val encoder = opusEncoder ?: return

    val remaining = availableSampleCount()
    if (remaining > 0) {
      val unpaddedLevel: Float? = if (enableAudioLevel) {
        val (rms, _) = computeMetrics(pendingBuffer, pendingStart, remaining)
        computeAudioLevel(rms)
      } else null

      System.arraycopy(pendingBuffer, pendingStart, frameBuffer, 0, remaining)
      frameBuffer.fill(0, remaining, samplesPerFrame)
      pendingStart = 0
      pendingEnd = 0

      val opusData = encodeFrame(encoder, frameBuffer)
      if (opusData != null && opusData.isNotEmpty()) {
        packetFrames.add(EncodedFrame(data = opusData, audioLevel = unpaddedLevel))
        totalFrames++
      }
    }

    emitCurrentBatch(System.currentTimeMillis().toDouble())
  }
}
