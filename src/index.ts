export { default } from './OpuslibModule'
export * from './Opuslib.types'
export { inspectOpusPacket } from './opusPacket'
export {
  OPUS_STREAM_PRESETS,
  OpusStreamError,
  useOpusStream,
} from './useOpusStream'
export {
  MAX_BITRATE,
  MAX_DRED_DURATION_MS,
  MAX_FRAMES_PER_CALLBACK,
  MIN_BITRATE,
  SUPPORTED_FRAME_SIZES,
  SUPPORTED_SAMPLE_RATES,
  toUint8Array,
  validateAudioConfig,
} from './validation'
