package expo.modules.opuslib

import android.content.Context
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import java.io.File
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.concurrent.thread
import kotlin.math.roundToInt

class AudioRecordManager(
  private val context: Context,
  private val config: AudioConfig
) {
  private val lifecycleLock = Any()

  @Volatile
  private var audioRecord: AudioRecord? = null
  @Volatile
  private var recordingThread: Thread? = null
  @Volatile
  private var processor: AudioProcessor? = null

  private var active = false
  private var samplesPerFrame = 0
  private val isRecording = AtomicBoolean(false)
  private val isPaused = AtomicBoolean(false)

  private var onAudioChunk: ((List<EncodedFrame>, Double, Int, Double, Int) -> Unit)? = null
  private var onStarted: ((timestamp: Double, sampleRate: Int, channels: Int, bitrate: Int, frameSize: Double, preSkip: Int) -> Unit)? = null
  private var onEnd: ((timestamp: Double, totalDuration: Double, totalPackets: Int, totalFrames: Int) -> Unit)? = null
  private var onAmplitude: ((Float, Float, Double) -> Unit)? = null
  private var onError: ((Exception, Boolean) -> Unit)? = null

  fun prepareAndStartCapture() {
    synchronized(lifecycleLock) {
      if (active) {
        throw AudioStreamException("ALREADY_STREAMING", "Already recording")
      }

      if (config.channels != 1) {
        throw AudioStreamException(
          "INVALID_AUDIO_CONFIG",
          "Unsupported channel count ${config.channels}. Only mono (1 channel) is supported."
        )
      }

      val frameSamples = (config.sampleRate * config.frameSize / 1000.0).roundToInt()
      val bufferSize = frameSamples * 2

      val minBufferSize = AudioRecord.getMinBufferSize(
        config.sampleRate,
        AudioFormat.CHANNEL_IN_MONO,
        AudioFormat.ENCODING_PCM_16BIT
      )

      if (minBufferSize == AudioRecord.ERROR || minBufferSize == AudioRecord.ERROR_BAD_VALUE) {
        throw AudioStreamException(
          "INVALID_AUDIO_CONFIG",
          "Invalid audio configuration: sample rate ${config.sampleRate}Hz"
        )
      }

      val actualBufferSize = maxOf(bufferSize, minBufferSize)

      var localRecord: AudioRecord? = null
      var localProcessor: AudioProcessor? = null

      try {
        localRecord = AudioRecord(
          MediaRecorder.AudioSource.MIC,
          config.sampleRate,
          AudioFormat.CHANNEL_IN_MONO,
          AudioFormat.ENCODING_PCM_16BIT,
          actualBufferSize
        )

        if (localRecord.state != AudioRecord.STATE_INITIALIZED) {
          throw AudioStreamException(
            "AUDIO_CAPTURE_ERROR",
            "AudioRecord not initialized properly"
          )
        }

        val proc = AudioProcessor(config)
        proc.setOnAudioChunk { frames, timestamp, seq, duration, frameCount ->
          onAudioChunk?.invoke(frames, timestamp, seq, duration, frameCount)
        }
        proc.setOnStarted { timestamp, sampleRate, channels, bitrate, frameSize, preSkip ->
          onStarted?.invoke(timestamp, sampleRate, channels, bitrate, frameSize, preSkip)
        }
        proc.setOnEnd { timestamp, totalDuration, totalPackets, totalFrames ->
          onEnd?.invoke(timestamp, totalDuration, totalPackets, totalFrames)
        }
        proc.setOnAmplitude { rms, peak, timestamp ->
          onAmplitude?.invoke(rms, peak, timestamp)
        }
        proc.setOnError { error ->
          onError?.invoke(error, false)
        }

        val debugFile = if (config.saveDebugAudio == true) {
          File(context.filesDir, "debug_pcm_${System.currentTimeMillis()}.raw")
        } else null

        proc.prepare(debugFile)
        localProcessor = proc

        localRecord.startRecording()
        if (localRecord.recordingState != AudioRecord.RECORDSTATE_RECORDING) {
          throw AudioStreamException(
            "AUDIO_CAPTURE_ERROR",
            "AudioRecord failed to enter recording state"
          )
        }

        audioRecord = localRecord
        processor = proc
        samplesPerFrame = frameSamples
        isPaused.set(false)
        active = true
      } catch (e: Throwable) {
        active = false
        isRecording.set(false)
        isPaused.set(false)
        localProcessor?.abort()
        processor = null
        try {
          if (localRecord?.recordingState == AudioRecord.RECORDSTATE_RECORDING) {
            localRecord.stop()
          }
        } catch (_: Exception) {
        }
        try {
          localRecord?.release()
        } catch (_: Exception) {
        }
        audioRecord = null

        if (e is AudioStreamException) {
          throw e
        }
        throw AudioStreamException("AUDIO_CAPTURE_ERROR", "Failed to start recording: ${e.message}")
      }
    }
  }

  fun beginDelivering() {
    val proc = synchronized(lifecycleLock) {
      if (active) processor else null
    } ?: return

    proc.emitStarted()

    synchronized(lifecycleLock) {
      if (!active) return
      val record = audioRecord ?: return
      val frameSamples = samplesPerFrame
      isRecording.set(true)
      recordingThread = thread(start = true, name = "AudioRecordThread") {
        captureLoop(record, proc, frameSamples)
      }
    }
  }

  fun stop() {
    stopInternal(fromCaptureThread = false, fatalError = null)
  }

  private fun stopInternal(fromCaptureThread: Boolean, fatalError: Exception?): Boolean {
    val activeProcessor: AudioProcessor?
    synchronized(lifecycleLock) {
      if (!active) {
        return false
      }
      active = false
      isRecording.set(false)

      val record = audioRecord
      val thread = recordingThread
      audioRecord = null
      recordingThread = null
      isPaused.set(false)

      record?.let {
        try {
          if (it.recordingState == AudioRecord.RECORDSTATE_RECORDING) {
            it.stop()
          }
        } catch (_: Exception) {
        }
      }

      var threadStopped = true
      if (!fromCaptureThread && thread != null) {
        thread.interrupt()
        try {
          thread.join(1000)
        } catch (_: InterruptedException) {
          Thread.currentThread().interrupt()
        }
        threadStopped = !thread.isAlive
      }

      if (fromCaptureThread || threadStopped) {
        try {
          record?.release()
        } catch (_: Exception) {
        }
      }

      activeProcessor = processor
      processor = null
    }

    if (fatalError != null) {
      onError?.invoke(fatalError, true)
    }

    activeProcessor?.flushAndStop()
    return true
  }

  fun pause() {
    isPaused.set(true)
  }

  fun resume() {
    isPaused.set(false)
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

  fun setOnError(callback: (Exception, Boolean) -> Unit) {
    this.onError = callback
  }

  private fun captureLoop(record: AudioRecord, proc: AudioProcessor, frameSamples: Int) {
    val buffer = ShortArray(frameSamples)
    var fatalError: Exception? = null

    while (isRecording.get()) {
      try {
        val samplesRead = record.read(buffer, 0, buffer.size)

        if (samplesRead < 0) {
          if (isRecording.get()) {
            fatalError = Exception("AudioRecord read error: $samplesRead")
          }
          break
        }

        if (samplesRead == 0) {
          Thread.sleep(10)
          continue
        }

        if (isPaused.get()) {
          continue
        }

        proc.pushSamples(buffer, samplesRead)
      } catch (_: InterruptedException) {
        break
      } catch (e: Exception) {
        if (isRecording.get()) {
          fatalError = e
        }
        break
      }
    }

    fatalError?.let { error ->
      stopInternal(fromCaptureThread = true, fatalError = error)
    }
  }
}
