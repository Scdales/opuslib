import Opuslib, {
  DEFAULT_ENCODER_CONFIG,
  MAX_BITRATE,
  MIN_BITRATE,
  OPUS_STREAM_PRESETS,
  OpusStreamError,
  SUPPORTED_FRAME_SIZES,
  SUPPORTED_SAMPLE_RATES,
  createOpusEncoder,
  inspectOpusPacket,
  toPcm16Bytes,
  toUint8Array,
  useOpusStream,
  validateAudioConfig,
  validateEncoderConfig,
} from '../index'

jest.mock('expo', () => ({
  NativeModule: class NativeModule {},
  requireNativeModule: jest.fn(() => ({
    getPermissionsAsync: jest.fn(),
    requestPermissionsAsync: jest.fn(),
    startStreaming: jest.fn().mockResolvedValue(undefined),
    stopStreaming: jest.fn().mockResolvedValue(undefined),
    pauseStreaming: jest.fn(),
    resumeStreaming: jest.fn(),
    createEncoder: jest.fn(),
    encodeEncoder: jest.fn(() => []),
    finishEncoder: jest.fn(() => []),
    cancelEncoder: jest.fn(),
    addListener: jest.fn(() => ({ remove: jest.fn() })),
  })),
}))

describe('package entry point', () => {
  it('default-exports the full public API surface and validation exports', () => {
    expect(typeof Opuslib.getPermissionsAsync).toBe('function')
    expect(typeof Opuslib.requestPermissionsAsync).toBe('function')
    expect(typeof Opuslib.startStreaming).toBe('function')
    expect(typeof Opuslib.stopStreaming).toBe('function')
    expect(typeof Opuslib.pauseStreaming).toBe('function')
    expect(typeof Opuslib.resumeStreaming).toBe('function')
    expect(typeof Opuslib.addListener).toBe('function')
    expect(typeof Opuslib.addAmplitudeListener).toBe('function')
    expect(typeof Opuslib.addAudioStartedListener).toBe('function')
    expect(typeof Opuslib.addAudioEndListener).toBe('function')
    expect(typeof Opuslib.addErrorListener).toBe('function')
    expect(typeof Opuslib.createEncoder).toBe('function')
    expect(typeof Opuslib.encodeEncoder).toBe('function')
    expect(typeof Opuslib.finishEncoder).toBe('function')
    expect(typeof Opuslib.cancelEncoder).toBe('function')
    expect(typeof createOpusEncoder).toBe('function')
    expect(typeof validateAudioConfig).toBe('function')
    expect(typeof validateEncoderConfig).toBe('function')
    expect(typeof toPcm16Bytes).toBe('function')
    expect(typeof toUint8Array).toBe('function')
    expect(typeof useOpusStream).toBe('function')
    expect(typeof inspectOpusPacket).toBe('function')
    expect(typeof OpusStreamError).toBe('function')
    expect(DEFAULT_ENCODER_CONFIG).toEqual({
      sampleRate: 16000,
      channels: 1,
      bitrate: 24000,
      frameSize: 20,
      enableAudioLevel: false,
    })
    expect(OPUS_STREAM_PRESETS.speech).toEqual({
      sampleRate: 16000,
      channels: 1,
      bitrate: 24000,
      frameSize: 20,
      framesPerCallback: 5,
    })
    expect(SUPPORTED_SAMPLE_RATES).toEqual([8000, 12000, 16000, 24000, 48000])
    expect(SUPPORTED_FRAME_SIZES).toEqual([2.5, 5, 10, 20, 40, 60])
    expect(MIN_BITRATE).toBe(500)
    expect(MAX_BITRATE).toBe(512000)
  })
})
