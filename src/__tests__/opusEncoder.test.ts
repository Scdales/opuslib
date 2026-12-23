import type {
  NativeEncoderSessionInfo,
  OpusPacket,
  ResolvedOpusEncoderConfig,
} from '../Opuslib.types'
import { createOpusEncoder } from '../opusEncoder'
import { OpusStreamError } from '../errors'

interface MockSession {
  config: ResolvedOpusEncoderConfig
  samplesPerFrame: number
  pending: number[]
  frameIndex: number
  closed: boolean
}

jest.mock('expo', () => {
  let nextHandle = 1
  const sessions = new Map<number, MockSession>()

  const makeFrameBytes = (
    frame: number[],
    frameIndex: number,
  ): Uint8Array => {
    let checksum = 0
    for (let i = 0; i < frame.length; i++) {
      checksum = (checksum * 31 + (frame[i] & 0xffff)) & 0xffff
    }
    return new Uint8Array([
      0x78,
      frameIndex & 0xff,
      checksum & 0xff,
      (checksum >> 8) & 0xff,
    ])
  }

  const nativeModule = {
    getPermissionsAsync: jest.fn(),
    requestPermissionsAsync: jest.fn(),
    startStreaming: jest.fn(),
    stopStreaming: jest.fn(),
    pauseStreaming: jest.fn(),
    resumeStreaming: jest.fn(),
    addListener: jest.fn(() => ({ remove: jest.fn() })),
    createEncoder: jest.fn(
      (config: ResolvedOpusEncoderConfig): NativeEncoderSessionInfo => {
        const handle = nextHandle++
        const samplesPerFrame = Math.round(
          (config.sampleRate * config.frameSize) / 1000,
        )
        sessions.set(handle, {
          config,
          samplesPerFrame,
          pending: [],
          frameIndex: 0,
          closed: false,
        })
        return {
          handle,
          sampleRate: config.sampleRate,
          channels: config.channels,
          bitrate: config.bitrate,
          frameSize: config.frameSize,
          samplesPerFrame,
          preSkip: config.sampleRate === 16000 ? 104 : 312,
        }
      },
    ),
    encodeEncoder: jest.fn((handle: number, pcmBytes: Uint8Array) => {
      const session = sessions.get(handle)
      if (!session || session.closed) {
        const err = new Error('Opus encoder is already closed.') as Error & {
          code: string
        }
        err.code = 'ENCODER_CLOSED'
        throw err
      }
      const view = new DataView(
        pcmBytes.buffer,
        pcmBytes.byteOffset,
        pcmBytes.byteLength,
      )
      for (let i = 0; i < pcmBytes.byteLength; i += 2) {
        session.pending.push(view.getInt16(i, true))
      }
      const out: { data: Uint8Array; audioLevel?: number }[] = []
      while (session.pending.length >= session.samplesPerFrame) {
        const frame = session.pending.splice(0, session.samplesPerFrame)
        const item: { data: Uint8Array; audioLevel?: number } = {
          data: makeFrameBytes(frame, session.frameIndex++),
        }
        if (session.config.enableAudioLevel) {
          item.audioLevel = frame.some((s) => s !== 0) ? 0.5 : 0
        }
        out.push(item)
      }
      return out
    }),
    finishEncoder: jest.fn((handle: number) => {
      const session = sessions.get(handle)
      if (!session || session.closed) {
        const err = new Error('Opus encoder is already closed.') as Error & {
          code: string
        }
        err.code = 'ENCODER_CLOSED'
        throw err
      }
      sessions.delete(handle)
      session.closed = true
      if (session.pending.length === 0) {
        return []
      }
      const padded = session.pending.slice()
      while (padded.length < session.samplesPerFrame) {
        padded.push(0)
      }
      const item: { data: Uint8Array; audioLevel?: number } = {
        data: makeFrameBytes(padded, session.frameIndex++),
      }
      if (session.config.enableAudioLevel) {
        item.audioLevel = session.pending.some((s) => s !== 0) ? 0.25 : 0
      }
      session.pending = []
      return [item]
    }),
    cancelEncoder: jest.fn((handle: number) => {
      const session = sessions.get(handle)
      if (session) {
        session.closed = true
        session.pending = []
        sessions.delete(handle)
      }
    }),
  }

  return {
    NativeModule: class NativeModule {},
    requireNativeModule: jest.fn(() => nativeModule),
    __nativeModule: nativeModule,
    __sessions: sessions,
  }
})

const expoMock = jest.requireMock('expo') as {
  __nativeModule: {
    getPermissionsAsync: jest.Mock
    requestPermissionsAsync: jest.Mock
    startStreaming: jest.Mock
    createEncoder: jest.Mock
    encodeEncoder: jest.Mock
    finishEncoder: jest.Mock
    cancelEncoder: jest.Mock
  }
  __sessions: Map<number, MockSession>
}

function makeFixture(length: number): Int16Array {
  const samples = new Int16Array(length)
  for (let i = 0; i < length; i++) {
    samples[i] = Math.round(12000 * Math.sin((2 * Math.PI * 440 * i) / 16000))
  }
  return samples
}

describe('createOpusEncoder', () => {
  afterEach(() => {
    expoMock.__sessions.clear()
  })

  it('creates an encoder with speech defaults and never requests microphone permissions', () => {
    const encoder = createOpusEncoder()

    expect(encoder.sampleRate).toBe(16000)
    expect(encoder.channels).toBe(1)
    expect(encoder.bitrate).toBe(24000)
    expect(encoder.frameSize).toBe(20)
    expect(encoder.samplesPerFrame).toBe(320)
    expect(encoder.preSkip).toBe(104)
    expect(encoder.closed).toBe(false)

    expect(expoMock.__nativeModule.getPermissionsAsync).not.toHaveBeenCalled()
    expect(
      expoMock.__nativeModule.requestPermissionsAsync,
    ).not.toHaveBeenCalled()
    expect(expoMock.__nativeModule.startStreaming).not.toHaveBeenCalled()

    encoder.cancel()
    expect(encoder.closed).toBe(true)
    expect(expoMock.__sessions.size).toBe(0)
  })

  it('produces identical packet payloads and metadata across single buffer, irregular chunks, and single-sample feeding', () => {
    const fixture = makeFixture(320 * 3 + 115)

    const encodeWithChunkSizes = (sizes: number[]): OpusPacket[] => {
      const enc = createOpusEncoder({
        sampleRate: 16000,
        channels: 1,
        bitrate: 24000,
      })
      const packets: OpusPacket[] = []
      let offset = 0
      let idx = 0
      while (offset < fixture.length) {
        const size = Math.min(
          sizes[idx % sizes.length],
          fixture.length - offset,
        )
        packets.push(...enc.encode(fixture.subarray(offset, offset + size)))
        offset += size
        idx += 1
      }
      packets.push(...enc.finish())
      return packets
    }

    const singleBuffer = encodeWithChunkSizes([fixture.length])
    const irregular = encodeWithChunkSizes([13, 257, 1, 500, 319, 7])
    const singleSamples = encodeWithChunkSizes([1])

    expect(singleBuffer).toHaveLength(4)
    expect(irregular).toHaveLength(4)
    expect(singleSamples).toHaveLength(4)

    for (let i = 0; i < 4; i++) {
      expect(singleBuffer[i].packetIndex).toBe(i)
      expect(singleBuffer[i].sampleOffset).toBe(i * 320)
      expect(singleBuffer[i].duration).toBe(20)
      expect(typeof singleBuffer[i].timestamp).toBe('number')
      expect(singleBuffer[i].audioLevel).toBeUndefined()

      expect(Array.from(irregular[i].data)).toEqual(
        Array.from(singleBuffer[i].data),
      )
      expect(irregular[i].packetIndex).toBe(i)
      expect(irregular[i].sampleOffset).toBe(i * 320)

      expect(Array.from(singleSamples[i].data)).toEqual(
        Array.from(singleBuffer[i].data),
      )
      expect(singleSamples[i].packetIndex).toBe(i)
      expect(singleSamples[i].sampleOffset).toBe(i * 320)
    }
  })

  it('accepts Uint8Array, ArrayBuffer, and sliced subarray views with non-zero byteOffset', () => {
    const fixture = makeFixture(320)
    const paddedBacking = new Int16Array(330)
    paddedBacking.set(fixture, 5)
    const int16Slice = paddedBacking.subarray(5, 325)
    const uint8Slice = new Uint8Array(
      paddedBacking.buffer,
      10,
      fixture.byteLength,
    )
    const arrayBuf = fixture.buffer.slice(0)

    const run = (input: Int16Array | Uint8Array | ArrayBuffer): Uint8Array => {
      const enc = createOpusEncoder()
      const packets = [...enc.encode(input), ...enc.finish()]
      expect(packets).toHaveLength(1)
      return packets[0].data
    }

    const fromInt16 = run(int16Slice)
    const fromUint8 = run(uint8Slice)
    const fromArrayBuffer = run(arrayBuf)

    expect(Array.from(fromUint8)).toEqual(Array.from(fromInt16))
    expect(Array.from(fromArrayBuffer)).toEqual(Array.from(fromInt16))
  })

  it('returns no packets on empty input and flushes nothing on finish after exact frame boundaries', () => {
    const emptyEnc = createOpusEncoder()
    expect(emptyEnc.encode(new Int16Array(0))).toEqual([])
    expect(emptyEnc.encode(new Uint8Array(0))).toEqual([])
    expect(emptyEnc.encode(new ArrayBuffer(0))).toEqual([])
    expect(expoMock.__nativeModule.encodeEncoder).not.toHaveBeenCalled()
    expect(emptyEnc.finish()).toEqual([])
    expect(emptyEnc.closed).toBe(true)

    const exactEnc = createOpusEncoder()
    const encoded = exactEnc.encode(makeFixture(640))
    expect(encoded).toHaveLength(2)
    expect(exactEnc.finish()).toEqual([])
    expect(exactEnc.closed).toBe(true)
  })

  it('discards buffered partial frames on cancel and close idempotently', () => {
    const encoder = createOpusEncoder()
    expect(encoder.encode(makeFixture(120))).toEqual([])
    encoder.cancel()
    expect(encoder.closed).toBe(true)
    expect(expoMock.__nativeModule.cancelEncoder).toHaveBeenCalledTimes(1)
    expect(expoMock.__nativeModule.finishEncoder).not.toHaveBeenCalled()

    encoder.cancel()
    encoder.close()
    expect(expoMock.__nativeModule.cancelEncoder).toHaveBeenCalledTimes(1)

    const second = createOpusEncoder()
    second.close()
    expect(second.closed).toBe(true)
    expect(expoMock.__sessions.size).toBe(0)
  })

  it('allows cancel after finish as a safe no-op for try/finally cleanup', () => {
    const encoder = createOpusEncoder()
    encoder.encode(makeFixture(320))
    encoder.finish()
    expect(() => encoder.cancel()).not.toThrow()
    expect(expoMock.__nativeModule.cancelEncoder).not.toHaveBeenCalled()
  })

  it('throws ENCODER_CLOSED when encode or finish is called after closing', () => {
    const finished = createOpusEncoder()
    finished.finish()

    try {
      finished.encode(makeFixture(320))
      throw new Error('expected throw')
    } catch (err) {
      expect(err).toBeInstanceOf(OpusStreamError)
      expect((err as OpusStreamError).code).toBe('ENCODER_CLOSED')
    }

    try {
      finished.finish()
      throw new Error('expected throw')
    } catch (err) {
      expect(err).toBeInstanceOf(OpusStreamError)
      expect((err as OpusStreamError).code).toBe('ENCODER_CLOSED')
    }

    const cancelled = createOpusEncoder()
    cancelled.cancel()
    expect(() => cancelled.encode(makeFixture(10))).toThrow(OpusStreamError)
    expect(() => cancelled.finish()).toThrow(OpusStreamError)
  })

  it('forwards audioLevel when enableAudioLevel is true and preserves zero audioLevel for silence', () => {
    const encoder = createOpusEncoder({ enableAudioLevel: true })
    const silentPackets = encoder.encode(new Int16Array(320))
    expect(silentPackets).toHaveLength(1)
    expect(silentPackets[0].audioLevel).toBe(0)

    const packets = encoder.encode(makeFixture(400))
    expect(packets).toHaveLength(1)
    expect(packets[0].packetIndex).toBe(1)
    expect(packets[0].audioLevel).toBe(0.5)

    const tail = encoder.finish()
    expect(tail).toHaveLength(1)
    expect(tail[0].packetIndex).toBe(2)
    expect(tail[0].sampleOffset).toBe(640)
    expect(tail[0].audioLevel).toBe(0.25)
  })

  it('normalizes Buffer-like Uint8Array subclasses before invoking native encodeEncoder', () => {
    class BufferLike extends Uint8Array {}
    const fixture = makeFixture(320)
    const backing = new Uint8Array(fixture.byteLength + 4)
    backing.set(new Uint8Array(fixture.buffer), 2)
    const sub = new BufferLike(backing.buffer, 2, fixture.byteLength)

    const encoder = createOpusEncoder()
    const packets = encoder.encode(sub)
    expect(packets).toHaveLength(1)
    const passedToNative = expoMock.__nativeModule.encodeEncoder.mock
      .calls[0][1] as Uint8Array
    expect(passedToNative.constructor).toBe(Uint8Array)
    expect(passedToNative.byteOffset).toBe(2)
    expect(passedToNative.byteLength).toBe(fixture.byteLength)
    encoder.cancel()
  })

  it('keeps encoder open and packetIndex intact if native encodeEncoder throws, and marks closed if finishEncoder throws', () => {
    const encoder = createOpusEncoder()
    expoMock.__nativeModule.encodeEncoder.mockImplementationOnce(() => {
      throw new Error('native encode failure')
    })

    expect(() => encoder.encode(makeFixture(320))).toThrow(
      'native encode failure',
    )
    expect(encoder.closed).toBe(false)

    const recovered = encoder.encode(makeFixture(320))
    expect(recovered).toHaveLength(1)
    expect(recovered[0].packetIndex).toBe(0)

    expoMock.__nativeModule.finishEncoder.mockImplementationOnce(() => {
      throw new Error('native finish failure')
    })
    expect(() => encoder.finish()).toThrow('native finish failure')
    expect(encoder.closed).toBe(true)
    expect(() => encoder.cancel()).not.toThrow()
    expect(expoMock.__nativeModule.cancelEncoder).not.toHaveBeenCalled()
  })

  it('keeps concurrent encoders isolated', () => {
    const a = createOpusEncoder({ sampleRate: 16000, frameSize: 20 })
    const b = createOpusEncoder({ sampleRate: 48000, frameSize: 10 })

    expect(a.samplesPerFrame).toBe(320)
    expect(b.samplesPerFrame).toBe(480)

    const aPackets = a.encode(makeFixture(320))
    const bPackets = b.encode(makeFixture(480))
    expect(aPackets[0].packetIndex).toBe(0)
    expect(aPackets[0].duration).toBe(20)
    expect(bPackets[0].packetIndex).toBe(0)
    expect(bPackets[0].duration).toBe(10)

    a.cancel()
    expect(a.closed).toBe(true)
    expect(b.closed).toBe(false)

    const bNext = b.encode(makeFixture(480))
    expect(bNext[0].packetIndex).toBe(1)
    expect(bNext[0].sampleOffset).toBe(480)
    b.finish()
    expect(expoMock.__sessions.size).toBe(0)
  })

  it('rejects invalid config and invalid PCM16 inputs before invoking native', () => {
    expect(() => createOpusEncoder({ channels: 2 })).toThrow(RangeError)
    expect(() => createOpusEncoder({ sampleRate: 44100 })).toThrow(RangeError)
    expect(() => createOpusEncoder({ frameSize: 15 })).toThrow(RangeError)
    expect(() => createOpusEncoder({ bitrate: 100 })).toThrow(RangeError)
    expect(expoMock.__nativeModule.createEncoder).not.toHaveBeenCalled()

    const encoder = createOpusEncoder()
    expect(() => encoder.encode(new Uint8Array(3))).toThrow(RangeError)
    expect(() => encoder.encode(new ArrayBuffer(5))).toThrow(RangeError)
    expect(() =>
      encoder.encode(new Float32Array(10) as unknown as Int16Array),
    ).toThrow(TypeError)
    expect(expoMock.__nativeModule.encodeEncoder).not.toHaveBeenCalled()
    encoder.cancel()
  })
})
