package expo.modules.opuslib

import android.Manifest
import android.content.pm.PackageManager
import androidx.core.content.ContextCompat
import expo.modules.interfaces.permissions.Permissions
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record

class OpuslibModule : Module() {
  private val stateLock = Any()
  private var audioRecordManager: AudioRecordManager? = null
  private var isStreaming = false

  override fun definition() = ModuleDefinition {
    Name("Opuslib")

    Events("audioChunk", "amplitude", "audioStarted", "audioEnd", "error")

    AsyncFunction("getPermissionsAsync") { promise: Promise ->
      Permissions.getPermissionsWithPermissionsManager(
        appContext.permissions,
        promise,
        Manifest.permission.RECORD_AUDIO
      )
    }

    AsyncFunction("requestPermissionsAsync") { promise: Promise ->
      Permissions.askForPermissionsWithPermissionsManager(
        appContext.permissions,
        promise,
        Manifest.permission.RECORD_AUDIO
      )
    }

    AsyncFunction("startStreaming") { config: AudioConfig ->
      startStreaming(config)
    }

    AsyncFunction("stopStreaming") {
      stopStreaming()
    }

    Function("pauseStreaming") {
      pauseStreaming()
    }

    Function("resumeStreaming") {
      resumeStreaming()
    }

    OnDestroy {
      stopStreaming()
    }
  }

  private fun validateConfig(config: AudioConfig) {
    OpusEncoder.validateConfig(
      sampleRate = config.sampleRate,
      channels = config.channels,
      bitrate = config.bitrate,
      frameSizeMs = config.frameSize,
      dredDurationMs = config.dredDuration ?: 0
    )
    val framesPerCallback = config.framesPerCallback ?: 1
    if (framesPerCallback < 1 || framesPerCallback > OpusEncoder.MAX_FRAMES_PER_CALLBACK) {
      throw AudioStreamException(
        "INVALID_AUDIO_CONFIG",
        "framesPerCallback must be between 1 and ${OpusEncoder.MAX_FRAMES_PER_CALLBACK}."
      )
    }
    val interval = config.amplitudeEventInterval ?: 16.0
    if (!interval.isFinite() || interval <= 0.0) {
      throw AudioStreamException(
        "INVALID_AUDIO_CONFIG",
        "amplitudeEventInterval must be a finite number greater than 0."
      )
    }
  }

  private fun startStreaming(config: AudioConfig) {
    validateConfig(config)

    val context = appContext.reactContext ?: throw AudioStreamException(
      "NO_CONTEXT",
      "React context not available"
    )

    if (ContextCompat.checkSelfPermission(
        context,
        Manifest.permission.RECORD_AUDIO
      ) != PackageManager.PERMISSION_GRANTED
    ) {
      throw AudioStreamException(
        "PERMISSION_DENIED",
        "Microphone permission not granted"
      )
    }

    val manager = synchronized(stateLock) {
      if (isStreaming) {
        throw AudioStreamException("ALREADY_STREAMING", "Audio streaming is already active")
      }

      val created = AudioRecordManager(context, config)

      created.setOnAudioChunk { frames, timestamp, sequenceNumber, duration, frameCount ->
        val frameObjects = frames.map { frame ->
          val obj = mutableMapOf<String, Any>("data" to frame.data)
          frame.audioLevel?.let { obj["audioLevel"] = it }
          obj
        }
        sendEvent("audioChunk", mapOf(
          "data" to frames.first().data,
          "frames" to frameObjects,
          "timestamp" to timestamp,
          "sequenceNumber" to sequenceNumber,
          "duration" to duration,
          "frameCount" to frameCount
        ))
      }

      created.setOnStarted { timestamp, sampleRate, channels, bitrate, frameSize, preSkip ->
        sendEvent("audioStarted", mapOf(
          "timestamp" to timestamp,
          "sampleRate" to sampleRate,
          "channels" to channels,
          "bitrate" to bitrate,
          "frameSize" to frameSize,
          "preSkip" to preSkip
        ))
      }

      created.setOnEnd { timestamp, totalDuration, totalPackets, totalFrames ->
        sendEvent("audioEnd", mapOf(
          "timestamp" to timestamp,
          "totalDuration" to totalDuration,
          "totalPackets" to totalPackets,
          "totalFrames" to totalFrames,
          "totalCallbacks" to totalPackets
        ))
      }

      created.setOnAmplitude { rms, peak, timestamp ->
        sendEvent("amplitude", mapOf(
          "rms" to rms,
          "peak" to peak,
          "timestamp" to timestamp
        ))
      }

      created.setOnError { error, isFatal ->
        if (isFatal) {
          synchronized(stateLock) {
            if (audioRecordManager === created) {
              audioRecordManager = null
              isStreaming = false
            }
          }
        }
        val code = if (error is AudioStreamException) error.code else "AUDIO_CAPTURE_ERROR"
        sendEvent("error", mapOf(
          "code" to code,
          "message" to (error.message ?: "Audio capture error")
        ))
      }

      created.prepareAndStartCapture()

      audioRecordManager = created
      isStreaming = true
      created
    }

    manager.beginDelivering()
  }

  private fun stopStreaming() {
    val manager = synchronized(stateLock) {
      if (!isStreaming) {
        return
      }
      val current = audioRecordManager
      audioRecordManager = null
      isStreaming = false
      current
    }

    manager?.stop()
  }

  private fun pauseStreaming() {
    val manager = synchronized(stateLock) {
      if (isStreaming) audioRecordManager else null
    }
    manager?.pause()
  }

  private fun resumeStreaming() {
    val manager = synchronized(stateLock) {
      if (isStreaming) audioRecordManager else null
    }
    manager?.resume()
  }
}

class AudioConfig : Record {
  @Field
  var sampleRate: Int = 16000

  @Field
  var channels: Int = 1

  @Field
  var bitrate: Int = 24000

  @Field
  var frameSize: Double = 20.0

  @Field
  var packetDuration: Double? = null

  @Field
  var framesPerCallback: Int? = 1

  @Field
  var dredDuration: Int? = 0

  @Field
  var enableAmplitudeEvents: Boolean? = false

  @Field
  var amplitudeEventInterval: Double? = 16.0

  @Field
  var enableAudioLevel: Boolean? = false

  @Field
  var saveDebugAudio: Boolean? = false
}

class AudioStreamException(code: String, message: String) : CodedException(code, message, null)
