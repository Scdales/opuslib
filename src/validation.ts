import type { AudioChunkEvent, AudioConfig, OpusFrame } from './Opuslib.types'

export const SUPPORTED_SAMPLE_RATES = [8000, 12000, 16000, 24000, 48000] as const
export const SUPPORTED_FRAME_SIZES = [2.5, 5, 10, 20, 40, 60] as const
export const MIN_BITRATE = 500
export const MAX_BITRATE = 512000
export const MAX_FRAMES_PER_CALLBACK = 1000
export const MAX_DRED_DURATION_MS = 1000

export type BinaryPayload = Uint8Array | ArrayBuffer | ArrayBufferView

export interface RawOpusFrame {
  data: BinaryPayload
  audioLevel?: number
}

export interface RawAudioChunkEvent {
  data: BinaryPayload
  frames?: RawOpusFrame[]
  timestamp: number
  sequenceNumber: number
  duration: number
  frameCount: number
}

export function validateAudioConfig(config: AudioConfig): AudioConfig {
  if (config.channels !== 1) {
    throw new RangeError(
      `Unsupported channel count ${config.channels}. Only mono (1 channel) is supported.`,
    )
  }

  if (
    !(SUPPORTED_SAMPLE_RATES as readonly number[]).includes(config.sampleRate)
  ) {
    throw new RangeError(
      `Unsupported sample rate ${config.sampleRate}. Supported rates: ${SUPPORTED_SAMPLE_RATES.join(', ')}.`,
    )
  }

  if (
    !(SUPPORTED_FRAME_SIZES as readonly number[]).includes(config.frameSize)
  ) {
    throw new RangeError(
      `Unsupported frame size ${config.frameSize}ms. Supported sizes: ${SUPPORTED_FRAME_SIZES.join(', ')}.`,
    )
  }

  if (
    !Number.isInteger(config.bitrate) ||
    config.bitrate < MIN_BITRATE ||
    config.bitrate > MAX_BITRATE
  ) {
    throw new RangeError(
      `Bitrate ${config.bitrate} must be an integer between ${MIN_BITRATE} and ${MAX_BITRATE}.`,
    )
  }

  if (config.framesPerCallback !== undefined) {
    if (
      !Number.isInteger(config.framesPerCallback) ||
      config.framesPerCallback < 1 ||
      config.framesPerCallback > MAX_FRAMES_PER_CALLBACK
    ) {
      throw new RangeError(
        `framesPerCallback must be an integer between 1 and ${MAX_FRAMES_PER_CALLBACK}, received ${config.framesPerCallback}.`,
      )
    }
  }

  if (config.dredDuration !== undefined) {
    if (
      !Number.isInteger(config.dredDuration) ||
      config.dredDuration < 0 ||
      config.dredDuration > MAX_DRED_DURATION_MS
    ) {
      throw new RangeError(
        `dredDuration must be an integer between 0 and ${MAX_DRED_DURATION_MS}, received ${config.dredDuration}.`,
      )
    }
  }

  if (config.amplitudeEventInterval !== undefined) {
    if (
      !Number.isFinite(config.amplitudeEventInterval) ||
      config.amplitudeEventInterval <= 0
    ) {
      throw new RangeError(
        `amplitudeEventInterval must be a finite number > 0, received ${config.amplitudeEventInterval}.`,
      )
    }
  }

  return {
    ...config,
    framesPerCallback: config.framesPerCallback ?? 1,
    dredDuration: config.dredDuration ?? 0,
  }
}

export function toUint8Array(value: BinaryPayload): Uint8Array {
  if (value instanceof Uint8Array) {
    return value
  }
  if (ArrayBuffer.isView(value)) {
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
  }
  if (value instanceof ArrayBuffer) {
    return new Uint8Array(value)
  }
  throw new TypeError('Expected binary payload (Uint8Array or ArrayBuffer)')
}

export function normalizeAudioChunkEvent(
  raw: RawAudioChunkEvent,
): AudioChunkEvent {
  const frames: OpusFrame[] = Array.isArray(raw.frames)
    ? raw.frames.map((frame) => {
        const normalized: OpusFrame = { data: toUint8Array(frame.data) }
        if (frame.audioLevel !== undefined) {
          normalized.audioLevel = frame.audioLevel
        }
        return normalized
      })
    : [{ data: toUint8Array(raw.data) }]

  const data = frames[0]?.data ?? toUint8Array(raw.data)

  return {
    data,
    frames,
    timestamp: raw.timestamp,
    sequenceNumber: raw.sequenceNumber,
    duration: raw.duration,
    frameCount: raw.frameCount ?? frames.length,
  }
}
