export { default } from './OpuslibModule'
export * from './Opuslib.types'
export { createOpusEncoder } from './opusEncoder'
export { inspectOpusPacket } from './opusPacket'
export {
  OPUS_STREAM_PRESETS,
  OpusStreamError,
  useOpusStream,
} from './useOpusStream'
export {
  DEFAULT_ENCODER_CONFIG,
  MAX_BITRATE,
  MAX_DRED_DURATION_MS,
  MAX_FRAMES_PER_CALLBACK,
  MIN_BITRATE,
  SUPPORTED_FRAME_SIZES,
  SUPPORTED_SAMPLE_RATES,
  toPcm16Bytes,
  toUint8Array,
  validateAudioConfig,
  validateEncoderConfig,
} from './validation'
