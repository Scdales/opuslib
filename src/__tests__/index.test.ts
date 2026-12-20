import Opuslib, {
  MAX_BITRATE,
  MIN_BITRATE,
  SUPPORTED_FRAME_SIZES,
  SUPPORTED_SAMPLE_RATES,
  toUint8Array,
  validateAudioConfig,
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
    expect(typeof validateAudioConfig).toBe('function')
    expect(typeof toUint8Array).toBe('function')
    expect(SUPPORTED_SAMPLE_RATES).toEqual([8000, 12000, 16000, 24000, 48000])
    expect(SUPPORTED_FRAME_SIZES).toEqual([2.5, 5, 10, 20, 40, 60])
    expect(MIN_BITRATE).toBe(500)
    expect(MAX_BITRATE).toBe(512000)
  })
})
