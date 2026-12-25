import type {
  AudioChunkEvent,
  AudioConfig,
  OpusEncoderConfig,
  OpusFrame,
  Pcm16Input,
  ResolvedOpusEncoderConfig,
} from './Opuslib.types'

export const SUPPORTED_SAMPLE_RATES = [8000, 12000, 16000, 24000, 48000] as const
export const SUPPORTED_FRAME_SIZES = [2.5, 5, 10, 20, 40, 60] as const
export const MIN_BITRATE = 500
export const MAX_BITRATE = 512000
export const MAX_FRAMES_PER_CALLBACK = 1000
export const MAX_DRED_DURATION_MS = 1000

export const DEFAULT_ENCODER_CONFIG: Readonly<ResolvedOpusEncoderConfig> = {
  sampleRate: 16000,
  channels: 1,
  bitrate: 24000,
  frameSize: 20,
  enableAudioLevel: false,
}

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

function validateCoreCodecConfig(config: {
  sampleRate: number
  channels: number
  bitrate: number
  frameSize: number
}): void {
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
}

export function validateEncoderConfig(
  config: OpusEncoderConfig = {},
): ResolvedOpusEncoderConfig {
  const resolved: ResolvedOpusEncoderConfig = {
    sampleRate: config.sampleRate ?? DEFAULT_ENCODER_CONFIG.sampleRate,
    channels: config.channels ?? DEFAULT_ENCODER_CONFIG.channels,
    bitrate: config.bitrate ?? DEFAULT_ENCODER_CONFIG.bitrate,
    frameSize: config.frameSize ?? DEFAULT_ENCODER_CONFIG.frameSize,
    enableAudioLevel:
      config.enableAudioLevel ?? DEFAULT_ENCODER_CONFIG.enableAudioLevel,
  }
  validateCoreCodecConfig(resolved)
  return resolved
}

export function validateAudioConfig(config: AudioConfig): AudioConfig {
  validateCoreCodecConfig(config)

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

function isArrayBuffer(value: unknown): value is ArrayBuffer {
  return (
    value instanceof ArrayBuffer ||
    Object.prototype.toString.call(value) === '[object ArrayBuffer]'
  )
}

function isUint8Array(value: unknown): value is Uint8Array {
  return (
    value instanceof Uint8Array ||
    (ArrayBuffer.isView(value) &&
      Object.prototype.toString.call(value) === '[object Uint8Array]')
  )
}

function isInt16Array(value: unknown): value is Int16Array {
  return (
    value instanceof Int16Array ||
    (ArrayBuffer.isView(value) &&
      Object.prototype.toString.call(value) === '[object Int16Array]')
  )
}

export function toUint8Array(value: BinaryPayload): Uint8Array {
  if (isUint8Array(value)) {
    return value
  }
  if (ArrayBuffer.isView(value)) {
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
  }
  if (isArrayBuffer(value)) {
    return new Uint8Array(value)
  }
  throw new TypeError('Expected binary payload (Uint8Array or ArrayBuffer)')
}

export function toPcm16Bytes(input: Pcm16Input): Uint8Array {
  if (isInt16Array(input)) {
    return new Uint8Array(input.buffer, input.byteOffset, input.byteLength)
  }
  let bytes: Uint8Array
  if (isUint8Array(input)) {
    bytes =
      input.constructor === Uint8Array
        ? input
        : new Uint8Array(input.buffer, input.byteOffset, input.byteLength)
  } else if (isArrayBuffer(input)) {
    bytes = new Uint8Array(input)
  } else {
    throw new TypeError(
      'Expected PCM16 audio input (Int16Array, Uint8Array, or ArrayBuffer).',
    )
  }
  if ((bytes.byteLength & 1) !== 0) {
    throw new RangeError(
      `PCM16 byte length must be even (2 bytes per sample), received ${bytes.byteLength}.`,
    )
  }
  return bytes
}

export function normalizeEncodedFrames(rawFrames: RawOpusFrame[]): OpusFrame[] {
  return rawFrames.map((frame) => {
    const normalized: OpusFrame = { data: toUint8Array(frame.data) }
    if (frame.audioLevel !== undefined) {
      normalized.audioLevel = frame.audioLevel
    }
    return normalized
  })
}

export function normalizeAudioChunkEvent(
  raw: RawAudioChunkEvent,
): AudioChunkEvent {
  const frames: OpusFrame[] = Array.isArray(raw.frames)
    ? normalizeEncodedFrames(raw.frames)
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
