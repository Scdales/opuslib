import type { AudioConfig } from '../Opuslib.types'
import {
  normalizeAudioChunkEvent,
  toPcm16Bytes,
  toUint8Array,
  validateAudioConfig,
  validateEncoderConfig,
} from '../validation'

const validSpeechConfig: AudioConfig = {
  sampleRate: 16000,
  channels: 1,
  bitrate: 24000,
  frameSize: 20,
}

describe('validateAudioConfig', () => {
  it('accepts a standard mono speech configuration and fills safe defaults', () => {
    const result = validateAudioConfig(validSpeechConfig)
    expect(result).toEqual({
      sampleRate: 16000,
      channels: 1,
      bitrate: 24000,
      frameSize: 20,
      framesPerCallback: 1,
      dredDuration: 0,
    })
  })

  it('accepts optional deprecated packetDuration for backward compatibility', () => {
    const result = validateAudioConfig({
      ...validSpeechConfig,
      packetDuration: 100,
      framesPerCallback: 5,
    })
    expect(result.packetDuration).toBe(100)
    expect(result.framesPerCallback).toBe(5)
  })

  it('rejects stereo and invalid channel counts before native capture', () => {
    expect(() =>
      validateAudioConfig({ ...validSpeechConfig, channels: 2 }),
    ).toThrow(RangeError)
    expect(() =>
      validateAudioConfig({ ...validSpeechConfig, channels: 0 }),
    ).toThrow(RangeError)
    expect(() =>
      validateAudioConfig({ ...validSpeechConfig, channels: -1 }),
    ).toThrow(RangeError)
  })

  it('rejects unsupported Opus sample rates', () => {
    expect(() =>
      validateAudioConfig({ ...validSpeechConfig, sampleRate: 44100 }),
    ).toThrow(RangeError)
    expect(() =>
      validateAudioConfig({ ...validSpeechConfig, sampleRate: 22050 }),
    ).toThrow(RangeError)
    expect(() =>
      validateAudioConfig({ ...validSpeechConfig, sampleRate: 0 }),
    ).toThrow(RangeError)
  })

  it('accepts 8 kHz, 12 kHz, 24 kHz, and 48 kHz Opus sample rates', () => {
    expect(
      validateAudioConfig({ ...validSpeechConfig, sampleRate: 8000 })
        .sampleRate,
    ).toBe(8000)
    expect(
      validateAudioConfig({ ...validSpeechConfig, sampleRate: 12000 })
        .sampleRate,
    ).toBe(12000)
    expect(
      validateAudioConfig({ ...validSpeechConfig, sampleRate: 24000 })
        .sampleRate,
    ).toBe(24000)
    expect(
      validateAudioConfig({ ...validSpeechConfig, sampleRate: 48000 })
        .sampleRate,
    ).toBe(48000)
  })

  it('rejects invalid Opus frame durations', () => {
    expect(() =>
      validateAudioConfig({ ...validSpeechConfig, frameSize: 15 }),
    ).toThrow(RangeError)
    expect(() =>
      validateAudioConfig({ ...validSpeechConfig, frameSize: 30 }),
    ).toThrow(RangeError)
    expect(() =>
      validateAudioConfig({ ...validSpeechConfig, frameSize: 120 }),
    ).toThrow(RangeError)
    expect(() =>
      validateAudioConfig({ ...validSpeechConfig, frameSize: 0 }),
    ).toThrow(RangeError)
  })

  it('accepts 2.5 ms and 60 ms boundary frame durations', () => {
    expect(
      validateAudioConfig({ ...validSpeechConfig, frameSize: 2.5 }).frameSize,
    ).toBe(2.5)
    expect(
      validateAudioConfig({ ...validSpeechConfig, frameSize: 60 }).frameSize,
    ).toBe(60)
  })

  it('accepts exact bitrate bounds and rejects fractional or out-of-range bitrates', () => {
    expect(
      validateAudioConfig({ ...validSpeechConfig, bitrate: 500 }).bitrate,
    ).toBe(500)
    expect(
      validateAudioConfig({ ...validSpeechConfig, bitrate: 512000 }).bitrate,
    ).toBe(512000)
    expect(() =>
      validateAudioConfig({ ...validSpeechConfig, bitrate: 499 }),
    ).toThrow(RangeError)
    expect(() =>
      validateAudioConfig({ ...validSpeechConfig, bitrate: 512001 }),
    ).toThrow(RangeError)
    expect(() =>
      validateAudioConfig({ ...validSpeechConfig, bitrate: 24000.5 }),
    ).toThrow(RangeError)
    expect(() =>
      validateAudioConfig({ ...validSpeechConfig, bitrate: Number.NaN }),
    ).toThrow(RangeError)
  })

  it('validates framesPerCallback bounds and rejects invalid values', () => {
    expect(
      validateAudioConfig({ ...validSpeechConfig, framesPerCallback: 1000 })
        .framesPerCallback,
    ).toBe(1000)
    expect(() =>
      validateAudioConfig({ ...validSpeechConfig, framesPerCallback: 0 }),
    ).toThrow(RangeError)
    expect(() =>
      validateAudioConfig({ ...validSpeechConfig, framesPerCallback: -2 }),
    ).toThrow(RangeError)
    expect(() =>
      validateAudioConfig({ ...validSpeechConfig, framesPerCallback: 2.5 }),
    ).toThrow(RangeError)
    expect(() =>
      validateAudioConfig({ ...validSpeechConfig, framesPerCallback: 1001 }),
    ).toThrow(RangeError)
    expect(() =>
      validateAudioConfig({
        ...validSpeechConfig,
        framesPerCallback: Number.POSITIVE_INFINITY,
      }),
    ).toThrow(RangeError)
  })

  it('validates dredDuration bounds and rejects negative, fractional, or oversized values', () => {
    expect(
      validateAudioConfig({ ...validSpeechConfig, dredDuration: 0 })
        .dredDuration,
    ).toBe(0)
    expect(
      validateAudioConfig({ ...validSpeechConfig, dredDuration: 1000 })
        .dredDuration,
    ).toBe(1000)
    expect(() =>
      validateAudioConfig({ ...validSpeechConfig, dredDuration: -1 }),
    ).toThrow(RangeError)
    expect(() =>
      validateAudioConfig({ ...validSpeechConfig, dredDuration: 1001 }),
    ).toThrow(RangeError)
    expect(() =>
      validateAudioConfig({ ...validSpeechConfig, dredDuration: 50.5 }),
    ).toThrow(RangeError)
    expect(() =>
      validateAudioConfig({ ...validSpeechConfig, dredDuration: Number.NaN }),
    ).toThrow(RangeError)
  })

  it('rejects non-positive, NaN, and infinite amplitudeEventInterval values', () => {
    expect(() =>
      validateAudioConfig({
        ...validSpeechConfig,
        amplitudeEventInterval: 0,
      }),
    ).toThrow(RangeError)
    expect(() =>
      validateAudioConfig({
        ...validSpeechConfig,
        amplitudeEventInterval: -10,
      }),
    ).toThrow(RangeError)
    expect(() =>
      validateAudioConfig({
        ...validSpeechConfig,
        amplitudeEventInterval: Number.NaN,
      }),
    ).toThrow(RangeError)
    expect(() =>
      validateAudioConfig({
        ...validSpeechConfig,
        amplitudeEventInterval: Number.POSITIVE_INFINITY,
      }),
    ).toThrow(RangeError)
  })
})

describe('toUint8Array', () => {
  it('returns an existing Uint8Array without copying', () => {
    const input = new Uint8Array([0x78, 0x01, 0x02])
    const output = toUint8Array(input)
    expect(output).toBe(input)
  })

  it('wraps an ArrayBuffer into a Uint8Array with identical bytes', () => {
    const buffer = new Uint8Array([0xf8, 0xff, 0xfe]).buffer
    const output = toUint8Array(buffer)
    expect(output).toBeInstanceOf(Uint8Array)
    expect(Array.from(output)).toEqual([0xf8, 0xff, 0xfe])
  })

  it('preserves byteOffset and byteLength for sliced typed array views', () => {
    const backing = new Uint8Array([10, 20, 30, 40, 50, 60]).buffer
    const view = new DataView(backing, 2, 3)
    const output = toUint8Array(view)
    expect(output).toBeInstanceOf(Uint8Array)
    expect(Array.from(output)).toEqual([30, 40, 50])
  })

  it('throws TypeError for non-binary values', () => {
    expect(() => toUint8Array('invalid' as unknown as Uint8Array)).toThrow(
      TypeError,
    )
    expect(() => toUint8Array(null as unknown as Uint8Array)).toThrow(TypeError)
  })
})

describe('normalizeAudioChunkEvent', () => {
  it('normalizes batched frames from mixed ArrayBuffer and Uint8Array payloads and preserves zero audioLevel', () => {
    const firstBuf = new Uint8Array([0x01, 0x02]).buffer
    const secondArr = new Uint8Array([0x03, 0x04, 0x05])
    const event = normalizeAudioChunkEvent({
      data: firstBuf,
      frames: [
        { data: firstBuf, audioLevel: 0 },
        { data: secondArr, audioLevel: 0.8 },
      ],
      timestamp: 1000,
      sequenceNumber: 7,
      duration: 40,
      frameCount: 2,
    })

    expect(event.data).toBeInstanceOf(Uint8Array)
    expect(Array.from(event.data)).toEqual([0x01, 0x02])
    expect(event.frames).toHaveLength(2)
    expect(Array.from(event.frames[0].data)).toEqual([0x01, 0x02])
    expect(event.frames[0].audioLevel).toBe(0)
    expect(event.frames[1].data).toBe(secondArr)
    expect(event.frames[1].audioLevel).toBe(0.8)
    expect(event.sequenceNumber).toBe(7)
    expect(event.duration).toBe(40)
    expect(event.frameCount).toBe(2)
  })

  it('handles empty frames array by normalizing top-level data', () => {
    const fallbackBuf = new Uint8Array([0xde, 0xad]).buffer
    const event = normalizeAudioChunkEvent({
      data: fallbackBuf,
      frames: [],
      timestamp: 1500,
      sequenceNumber: 1,
      duration: 0,
      frameCount: 0,
    })

    expect(event.frames).toEqual([])
    expect(event.data).toBeInstanceOf(Uint8Array)
    expect(Array.from(event.data)).toEqual([0xde, 0xad])
  })

  it('synthesizes a single-element frames array when legacy native payload omits frames', () => {
    const payload = new Uint8Array([0xaa, 0xbb]).buffer
    const event = normalizeAudioChunkEvent({
      data: payload,
      timestamp: 2000,
      sequenceNumber: 0,
      duration: 20,
      frameCount: 1,
    })

    expect(event.frames).toHaveLength(1)
    expect(Array.from(event.frames[0].data)).toEqual([0xaa, 0xbb])
    expect(event.data).toBe(event.frames[0].data)
  })
})

describe('validateEncoderConfig', () => {
  it('fills default mono speech settings when fields are omitted', () => {
    expect(validateEncoderConfig()).toEqual({
      sampleRate: 16000,
      channels: 1,
      bitrate: 24000,
      frameSize: 20,
      enableAudioLevel: false,
    })
    expect(validateEncoderConfig({ sampleRate: 48000, bitrate: 32000 })).toEqual(
      {
        sampleRate: 48000,
        channels: 1,
        bitrate: 32000,
        frameSize: 20,
        enableAudioLevel: false,
      },
    )
  })

  it('rejects unsupported channels, sample rates, frame sizes, and bitrates', () => {
    expect(() => validateEncoderConfig({ channels: 2 })).toThrow(RangeError)
    expect(() => validateEncoderConfig({ sampleRate: 44100 })).toThrow(
      RangeError,
    )
    expect(() => validateEncoderConfig({ frameSize: 15 })).toThrow(RangeError)
    expect(() => validateEncoderConfig({ bitrate: 499 })).toThrow(RangeError)
    expect(() => validateEncoderConfig({ bitrate: 512001 })).toThrow(RangeError)
  })
})

describe('toPcm16Bytes', () => {
  it('returns little-endian byte views for Int16Array, Uint8Array, and ArrayBuffer', () => {
    const samples = new Int16Array([0x0102, -1])
    const fromInt16 = toPcm16Bytes(samples)
    expect(fromInt16).toBeInstanceOf(Uint8Array)
    expect(Array.from(fromInt16)).toEqual([0x02, 0x01, 0xff, 0xff])

    const bytes = new Uint8Array([0x10, 0x20, 0x30, 0x40])
    expect(toPcm16Bytes(bytes)).toBe(bytes)
    expect(Array.from(toPcm16Bytes(bytes.buffer))).toEqual([
      0x10, 0x20, 0x30, 0x40,
    ])
  })

  it('respects subarray byteOffset and rejects odd byte lengths or unsupported types', () => {
    const backing = new Int16Array([10, 20, 30, 40])
    const slice = backing.subarray(1, 3)
    const view = toPcm16Bytes(slice)
    expect(view.byteLength).toBe(4)
    expect(new DataView(view.buffer, view.byteOffset, view.byteLength).getInt16(0, true)).toBe(20)
    expect(new DataView(view.buffer, view.byteOffset, view.byteLength).getInt16(2, true)).toBe(30)

    expect(() => toPcm16Bytes(new Uint8Array(3))).toThrow(RangeError)
    expect(() => toPcm16Bytes(new ArrayBuffer(1))).toThrow(RangeError)
    expect(() =>
      toPcm16Bytes(new Float32Array(2) as unknown as Int16Array),
    ).toThrow(TypeError)
    expect(() => toPcm16Bytes(null as unknown as Int16Array)).toThrow(TypeError)
  })

  it('normalizes Uint8Array subclasses such as Buffer to a plain Uint8Array view preserving byteOffset', () => {
    class BufferLike extends Uint8Array {}
    const backing = new Uint8Array([0x00, 0x00, 0x02, 0x01, 0xfe, 0xff, 0x99])
    const sub = new BufferLike(backing.buffer, 2, 4)

    const view = toPcm16Bytes(sub)
    expect(view.constructor).toBe(Uint8Array)
    expect(view.byteOffset).toBe(2)
    expect(view.byteLength).toBe(4)
    expect(Array.from(view)).toEqual([0x02, 0x01, 0xfe, 0xff])
  })
})
