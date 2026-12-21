import { act, renderHook } from '@testing-library/react-native'

import type {
  AmplitudeEvent,
  AudioChunkEvent,
  AudioConfig,
  AudioEndEvent,
  AudioStartedEvent,
  ErrorEvent,
  OpusPacket,
  PermissionResponse,
} from '../Opuslib.types'
import {
  OPUS_STREAM_PRESETS,
  OpusStreamError,
  useOpusStream,
} from '../useOpusStream'

type EventMap = {
  audioChunk: Set<(event: AudioChunkEvent) => void>
  amplitude: Set<(event: AmplitudeEvent) => void>
  audioStarted: Set<(event: AudioStartedEvent) => void>
  audioEnd: Set<(event: AudioEndEvent) => void>
  error: Set<(event: ErrorEvent) => void>
}

const listeners: EventMap = {
  audioChunk: new Set(),
  amplitude: new Set(),
  audioStarted: new Set(),
  audioEnd: new Set(),
  error: new Set(),
}

const grantedPermission: PermissionResponse = {
  status: 'granted',
  granted: true,
  canAskAgain: false,
  expires: 'never',
}

const deniedPermission: PermissionResponse = {
  status: 'denied',
  granted: false,
  canAskAgain: true,
  expires: 'never',
}

const mockGetPermissions = jest.fn<Promise<PermissionResponse>, []>()
const mockRequestPermissions = jest.fn<Promise<PermissionResponse>, []>()
const mockStartStreaming = jest.fn<Promise<void>, [AudioConfig]>()
const mockStopStreaming = jest.fn<Promise<void>, []>()
const mockPauseStreaming = jest.fn<void, []>()
const mockResumeStreaming = jest.fn<void, []>()

function mockSubscribe<K extends keyof EventMap>(
  name: K,
  fn: EventMap[K] extends Set<infer F> ? F : never,
) {
  ;(listeners[name] as Set<typeof fn>).add(fn)
  return {
    remove: () => {
      ;(listeners[name] as Set<typeof fn>).delete(fn)
    },
  }
}

jest.mock('../OpuslibModule', () => ({
  __esModule: true,
  default: {
    getPermissionsAsync: () => mockGetPermissions(),
    requestPermissionsAsync: () => mockRequestPermissions(),
    startStreaming: (config: AudioConfig) => mockStartStreaming(config),
    stopStreaming: () => mockStopStreaming(),
    pauseStreaming: () => mockPauseStreaming(),
    resumeStreaming: () => mockResumeStreaming(),
    addListener: (eventName: keyof EventMap, fn: never) =>
      mockSubscribe(eventName, fn),
    addAmplitudeListener: (fn: never) => mockSubscribe('amplitude', fn),
    addAudioStartedListener: (fn: never) => mockSubscribe('audioStarted', fn),
    addAudioEndListener: (fn: never) => mockSubscribe('audioEnd', fn),
    addErrorListener: (fn: never) => mockSubscribe('error', fn),
  },
}))

function emit<K extends keyof EventMap>(
  name: K,
  payload: EventMap[K] extends Set<(arg: infer A) => void> ? A : never,
) {
  for (const fn of Array.from(listeners[name])) {
    ;(fn as (arg: typeof payload) => void)(payload)
  }
}

function totalListenerCount(): number {
  return (
    listeners.audioChunk.size +
    listeners.amplitude.size +
    listeners.audioStarted.size +
    listeners.audioEnd.size +
    listeners.error.size
  )
}

function makeEndEvent(totalFrames: number, totalCallbacks: number): AudioEndEvent {
  return {
    timestamp: 2000,
    totalDuration: totalFrames * 20,
    totalPackets: totalCallbacks,
    totalFrames,
    totalCallbacks,
  }
}

beforeEach(() => {
  jest.clearAllMocks()
  listeners.audioChunk.clear()
  listeners.amplitude.clear()
  listeners.audioStarted.clear()
  listeners.audioEnd.clear()
  listeners.error.clear()
  mockGetPermissions.mockResolvedValue(grantedPermission)
  mockRequestPermissions.mockResolvedValue(grantedPermission)
  mockStartStreaming.mockResolvedValue(undefined)
  mockStopStreaming.mockResolvedValue(undefined)
})

afterEach(() => {
  jest.useRealTimers()
})

describe('useOpusStream', () => {
  it('starts with the speech preset and unpacks batched frames into ordered packets', async () => {
    const packets: OpusPacket[] = []
    const onStarted = jest.fn()

    const { result, unmount } = await renderHook(() =>
      useOpusStream({
        preset: 'speech',
        enableAudioLevel: true,
        onPacket: (packet) => packets.push(packet),
        onStarted,
      }),
    )

    await act(async () => {
      await result.current.stream.start()
    })

    expect(mockStartStreaming).toHaveBeenCalledWith({
      ...OPUS_STREAM_PRESETS.speech,
      dredDuration: 0,
      enableAudioLevel: true,
    })
    expect(result.current.isStreaming).toBe(true)

    const startedEvent: AudioStartedEvent = {
      timestamp: 1000,
      sampleRate: 16000,
      channels: 1,
      bitrate: 24000,
      frameSize: 20,
      preSkip: 312,
    }

    await act(async () => {
      emit('audioStarted', startedEvent)
      emit('audioChunk', {
        data: new Uint8Array([0x48, 0]),
        frames: [0, 1, 2, 3, 4].map((i) => ({
          data: new Uint8Array([0x48, i]),
          audioLevel: i * 0.2,
        })),
        timestamp: 1100,
        sequenceNumber: 0,
        duration: 100,
        frameCount: 5,
      })
    })

    expect(onStarted).toHaveBeenCalledWith(startedEvent)
    expect(result.current.session).toEqual(startedEvent)
    expect(packets).toHaveLength(5)
    expect(packets.map((p) => p.packetIndex)).toEqual([0, 1, 2, 3, 4])
    expect(packets.map((p) => p.sampleOffset)).toEqual([0, 320, 640, 960, 1280])
    expect(packets.map((p) => p.duration)).toEqual([20, 20, 20, 20, 20])
    expect(packets.map((p) => p.data[1])).toEqual([0, 1, 2, 3, 4])
    expect(packets[2].audioLevel).toBeCloseTo(0.4)

    await unmount()
  })

  it('produces identical packet indices and sample offsets when framesPerCallback is 1', async () => {
    const packets: OpusPacket[] = []
    const { result, unmount } = await renderHook(() =>
      useOpusStream({
        framesPerCallback: 1,
        onPacket: (packet) => packets.push(packet),
      }),
    )

    await act(async () => {
      await result.current.stream.start()
    })

    await act(async () => {
      for (let i = 0; i < 5; i++) {
        emit('audioChunk', {
          data: new Uint8Array([0x48, i]),
          frames: [{ data: new Uint8Array([0x48, i]) }],
          timestamp: 1000 + i * 20,
          sequenceNumber: i,
          duration: 20,
          frameCount: 1,
        })
      }
    })

    expect(packets.map((p) => p.packetIndex)).toEqual([0, 1, 2, 3, 4])
    expect(packets.map((p) => p.sampleOffset)).toEqual([0, 320, 640, 960, 1280])
    expect(packets.map((p) => p.data[1])).toEqual([0, 1, 2, 3, 4])

    await unmount()
  })

  it('automatically enables enableAmplitudeEvents when onAmplitude is provided unless disabled', async () => {
    const onAmplitude = jest.fn()
    const { result, unmount } = await renderHook(() =>
      useOpusStream({ onAmplitude }),
    )

    await act(async () => {
      await result.current.stream.start()
    })

    expect(mockStartStreaming).toHaveBeenCalledWith(
      expect.objectContaining({ enableAmplitudeEvents: true }),
    )
    expect(listeners.amplitude.size).toBe(1)

    await act(async () => {
      emit('amplitude', { rms: 0.3, peak: 0.8, timestamp: 1234 })
    })
    expect(onAmplitude).toHaveBeenCalledWith({
      rms: 0.3,
      peak: 0.8,
      timestamp: 1234,
    })

    await act(async () => {
      const p = result.current.stream.stop()
      emit('audioEnd', makeEndEvent(0, 0))
      await p
    })

    await act(async () => {
      await result.current.stream.start({ enableAmplitudeEvents: false })
    })
    expect(mockStartStreaming).toHaveBeenLastCalledWith(
      expect.objectContaining({ enableAmplitudeEvents: false }),
    )
    expect(listeners.amplitude.size).toBe(0)

    await unmount()
  })

  it('resolves stream.stop() only after flushed packets and audioEnd are delivered', async () => {
    const events: string[] = []
    const { result, unmount } = await renderHook(() =>
      useOpusStream({
        onPacket: (packet) => events.push(`packet:${packet.packetIndex}`),
        onEnd: (end) => events.push(`end:${end.totalFrames}`),
      }),
    )

    await act(async () => {
      await result.current.stream.start()
    })

    let stopResolved = false
    let stopResult: AudioEndEvent | null = null
    let stopPromise!: Promise<AudioEndEvent | null>

    await act(async () => {
      stopPromise = result.current.stream.stop().then((res) => {
        stopResolved = true
        stopResult = res
        return res
      })
      await Promise.resolve()
    })

    expect(stopResolved).toBe(false)
    expect(result.current.isStopping).toBe(true)

    const endEvent = makeEndEvent(2, 1)
    await act(async () => {
      emit('audioChunk', {
        data: new Uint8Array([0x48, 10]),
        frames: [
          { data: new Uint8Array([0x48, 10]) },
          { data: new Uint8Array([0x48, 11]) },
        ],
        timestamp: 1990,
        sequenceNumber: 0,
        duration: 40,
        frameCount: 2,
      })
      emit('audioEnd', endEvent)
      await stopPromise
    })

    expect(stopResolved).toBe(true)
    expect(stopResult).toEqual(endEvent)
    expect(events).toEqual(['packet:0', 'packet:1', 'end:2'])
    expect(result.current.isStreaming).toBe(false)
    expect(result.current.isStopping).toBe(false)
    expect(totalListenerCount()).toBe(0)

    await unmount()
  })

  it('keeps stream locked until stopStreaming settles when audioEnd arrives first, then restarts cleanly', async () => {
    jest.useFakeTimers()

    let resolveNativeStop!: () => void
    mockStopStreaming.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolveNativeStop = resolve
        }),
    )

    const { result, unmount } = await renderHook(() => useOpusStream())

    await act(async () => {
      await result.current.stream.start()
    })

    let resolved = false
    let stopPromise!: Promise<AudioEndEvent | null>
    const endEvent = makeEndEvent(1, 1)

    await act(async () => {
      stopPromise = result.current.stream.stop().then((val) => {
        resolved = true
        return val
      })
      emit('audioEnd', endEvent)
      await Promise.resolve()
    })

    expect(resolved).toBe(false)
    expect(result.current.isStopping).toBe(true)

    let earlyStartError: unknown
    await act(async () => {
      try {
        await result.current.stream.start()
      } catch (err) {
        earlyStartError = err
      }
    })
    expect((earlyStartError as OpusStreamError).code).toBe('ALREADY_STREAMING')

    await act(async () => {
      resolveNativeStop()
      await stopPromise
    })

    expect(resolved).toBe(true)
    expect(await stopPromise).toEqual(endEvent)
    expect(result.current.isStopping).toBe(false)
    expect(totalListenerCount()).toBe(0)

    await act(async () => {
      await result.current.stream.start()
    })
    expect(result.current.isStreaming).toBe(true)

    await act(async () => {
      jest.advanceTimersByTime(3000)
    })
    expect(result.current.isStreaming).toBe(true)

    await unmount()
  })

  it('waits for in-flight native startStreaming before invoking stopStreaming so native capture cannot leak', async () => {
    let resolveNativeStart!: () => void
    mockStartStreaming.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolveNativeStart = resolve
        }),
    )

    const { result, unmount } = await renderHook(() => useOpusStream())

    let startError: unknown
    let startPromise!: Promise<void>
    let stopPromise!: Promise<AudioEndEvent | null>

    await act(async () => {
      startPromise = result.current.stream.start().catch((err) => {
        startError = err
      })
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(mockStartStreaming).toHaveBeenCalledTimes(1)

    await act(async () => {
      stopPromise = result.current.stream.stop()
      await Promise.resolve()
    })
    expect(mockStopStreaming).not.toHaveBeenCalled()

    const endEvent = makeEndEvent(0, 0)
    await act(async () => {
      resolveNativeStart()
      await startPromise
      emit('audioEnd', endEvent)
      await stopPromise
    })

    expect(mockStopStreaming).toHaveBeenCalledTimes(1)
    expect((startError as OpusStreamError).code).toBe(
      'STREAM_STOPPED_DURING_START',
    )
    expect(await stopPromise).toEqual(endEvent)
    expect(result.current.isStreaming).toBe(false)
    expect(totalListenerCount()).toBe(0)

    await unmount()
  })

  it('resolves stop() promptly with null when in-flight startStreaming rejects', async () => {
    let rejectNativeStart!: (err: Error) => void
    mockStartStreaming.mockImplementationOnce(
      () =>
        new Promise<void>((_, reject) => {
          rejectNativeStart = reject
        }),
    )

    const { result, unmount } = await renderHook(() => useOpusStream())

    let startPromise!: Promise<void>
    let stopPromise!: Promise<AudioEndEvent | null>

    await act(async () => {
      startPromise = result.current.stream.start().catch(() => {})
      await Promise.resolve()
      await Promise.resolve()
      stopPromise = result.current.stream.stop()
      rejectNativeStart(new Error('Aborted during start'))
      await Promise.all([startPromise, stopPromise])
    })

    expect(await stopPromise).toBeNull()
    expect(mockStopStreaming).not.toHaveBeenCalled()
    expect(result.current.isStreaming).toBe(false)
    expect(totalListenerCount()).toBe(0)

    await unmount()
  })

  it('settles stop() even if onEnd or onError throws synchronously', async () => {
    const { result, unmount } = await renderHook(() =>
      useOpusStream({
        onEnd: () => {
          throw new Error('user onEnd bug')
        },
        onError: () => {
          throw new Error('user onError bug')
        },
      }),
    )

    await act(async () => {
      await result.current.stream.start()
    })

    const endEvent = makeEndEvent(1, 1)
    let stopResult: AudioEndEvent | null = null
    await act(async () => {
      const p = result.current.stream.stop()
      try {
        emit('audioEnd', endEvent)
      } catch {
      }
      stopResult = await p
    })
    expect(stopResult).toEqual(endEvent)

    await act(async () => {
      await result.current.stream.start()
    })
    mockStopStreaming.mockRejectedValueOnce(new Error('native stop failed'))

    let stopErr: unknown
    await act(async () => {
      try {
        await result.current.stream.stop()
      } catch (err) {
        stopErr = err
      }
    })
    expect((stopErr as OpusStreamError).message).toBe('native stop failed')
    expect(await result.current.stream.stop()).toBeNull()

    await unmount()
  })

  it('resolves stop() via fallback timer if native never emits audioEnd without breaking later streams', async () => {
    jest.useFakeTimers()
    const { result, unmount } = await renderHook(() => useOpusStream())

    await act(async () => {
      await result.current.stream.start()
    })

    let stopPromise!: Promise<AudioEndEvent | null>
    await act(async () => {
      stopPromise = result.current.stream.stop()
      await Promise.resolve()
    })
    await act(async () => {
      jest.advanceTimersByTime(2000)
      await stopPromise
    })

    expect(await stopPromise).toBeNull()
    expect(result.current.isStreaming).toBe(false)
    expect(totalListenerCount()).toBe(0)

    await act(async () => {
      await result.current.stream.start()
    })
    expect(result.current.isStreaming).toBe(true)

    await unmount()
  })

  it('does not leak events across restarts and resets packetIndex to 0', async () => {
    const packets: OpusPacket[] = []
    const { result, unmount } = await renderHook(() =>
      useOpusStream({
        onPacket: (p) => packets.push(p),
      }),
    )

    await act(async () => {
      await result.current.stream.start()
    })

    await act(async () => {
      emit('audioChunk', {
        data: new Uint8Array([0x48, 1]),
        frames: [{ data: new Uint8Array([0x48, 1]) }],
        timestamp: 1000,
        sequenceNumber: 0,
        duration: 20,
        frameCount: 1,
      })
      const p = result.current.stream.stop()
      emit('audioEnd', makeEndEvent(1, 1))
      await p
    })

    await act(async () => {
      emit('audioChunk', {
        data: new Uint8Array([0x48, 99]),
        frames: [{ data: new Uint8Array([0x48, 99]) }],
        timestamp: 1500,
        sequenceNumber: 1,
        duration: 20,
        frameCount: 1,
      })
    })
    expect(packets).toHaveLength(1)

    await act(async () => {
      await result.current.stream.start()
    })
    await act(async () => {
      emit('audioChunk', {
        data: new Uint8Array([0x48, 2]),
        frames: [{ data: new Uint8Array([0x48, 2]) }],
        timestamp: 2000,
        sequenceNumber: 0,
        duration: 20,
        frameCount: 1,
      })
    })

    expect(packets).toHaveLength(2)
    expect(packets[1].packetIndex).toBe(0)
    expect(packets[1].sampleOffset).toBe(0)

    await act(async () => {
      const p = result.current.stream.stop()
      emit('audioEnd', makeEndEvent(1, 1))
      await p
    })

    await unmount()
  })

  it('handles permission denial cleanly and allows retry once granted', async () => {
    mockGetPermissions.mockResolvedValueOnce(deniedPermission)
    mockRequestPermissions.mockResolvedValueOnce(deniedPermission)

    const onError = jest.fn()
    const { result, unmount } = await renderHook(() =>
      useOpusStream({ onError }),
    )

    let caught: unknown
    await act(async () => {
      try {
        await result.current.stream.start()
      } catch (err) {
        caught = err
      }
    })

    expect(caught).toBeInstanceOf(OpusStreamError)
    expect((caught as OpusStreamError).code).toBe('PERMISSION_DENIED')
    expect(result.current.error?.code).toBe('PERMISSION_DENIED')
    expect(onError).toHaveBeenCalledTimes(1)
    expect(mockStartStreaming).not.toHaveBeenCalled()
    expect(totalListenerCount()).toBe(0)

    mockGetPermissions.mockResolvedValueOnce(deniedPermission)
    mockRequestPermissions.mockResolvedValueOnce(grantedPermission)

    await act(async () => {
      await result.current.stream.start()
    })

    expect(result.current.isStreaming).toBe(true)
    expect(result.current.error).toBeNull()
    expect(result.current.permission?.granted).toBe(true)

    await unmount()
  })

  it('rejects invalid config before requesting permissions or registering listeners', async () => {
    const { result, unmount } = await renderHook(() =>
      useOpusStream({ channels: 2 }),
    )

    let caught: unknown
    await act(async () => {
      try {
        await result.current.stream.start()
      } catch (err) {
        caught = err
      }
    })

    expect(caught).toBeInstanceOf(OpusStreamError)
    expect((caught as OpusStreamError).code).toBe('INVALID_AUDIO_CONFIG')
    expect(mockGetPermissions).not.toHaveBeenCalled()
    expect(mockStartStreaming).not.toHaveBeenCalled()
    expect(totalListenerCount()).toBe(0)

    await unmount()
  })

  it('rejects a second concurrent stream on the same or another hook instance', async () => {
    const first = await renderHook(() => useOpusStream())
    const second = await renderHook(() => useOpusStream())

    await act(async () => {
      await first.result.current.stream.start()
    })

    let sameInstanceErr: unknown
    await act(async () => {
      try {
        await first.result.current.stream.start()
      } catch (err) {
        sameInstanceErr = err
      }
    })
    expect((sameInstanceErr as OpusStreamError).code).toBe('ALREADY_STREAMING')

    let otherInstanceErr: unknown
    await act(async () => {
      try {
        await second.result.current.stream.start()
      } catch (err) {
        otherInstanceErr = err
      }
    })
    expect((otherInstanceErr as OpusStreamError).code).toBe('ALREADY_STREAMING')
    expect(first.result.current.isStreaming).toBe(true)
    expect(second.result.current.isStreaming).toBe(false)

    await act(async () => {
      const stopPromise = first.result.current.stream.stop()
      emit('audioEnd', makeEndEvent(0, 0))
      await stopPromise
    })

    await act(async () => {
      await second.result.current.stream.start()
    })
    expect(second.result.current.isStreaming).toBe(true)

    await first.unmount()
    await second.unmount()
  })

  it('aborts cleanly if stop() is called while awaiting microphone permission', async () => {
    let resolvePerm!: (perm: PermissionResponse) => void
    mockGetPermissions.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolvePerm = resolve
        }),
    )

    const { result, unmount } = await renderHook(() => useOpusStream())

    let startError: unknown
    let startPromise!: Promise<void>
    let stopPromise!: Promise<AudioEndEvent | null>

    await act(async () => {
      startPromise = result.current.stream.start().catch((err) => {
        startError = err
      })
      stopPromise = result.current.stream.stop()
      resolvePerm(grantedPermission)
      await Promise.all([startPromise, stopPromise])
    })

    expect((startError as OpusStreamError).code).toBe(
      'STREAM_STOPPED_DURING_START',
    )
    expect(await stopPromise).toBeNull()
    expect(mockStartStreaming).not.toHaveBeenCalled()
    expect(result.current.isStreaming).toBe(false)
    expect(totalListenerCount()).toBe(0)

    await unmount()
  })

  it('surfaces native error events and resets state when fatal audioEnd follows', async () => {
    const onError = jest.fn()
    const { result, unmount } = await renderHook(() =>
      useOpusStream({ onError }),
    )

    await act(async () => {
      await result.current.stream.start()
    })

    await act(async () => {
      emit('error', {
        code: 'AUDIO_CAPTURE_ERROR',
        message: 'Hardware route lost',
      })
      emit('audioEnd', makeEndEvent(0, 0))
    })

    expect(onError).toHaveBeenCalledTimes(1)
    expect(result.current.error?.code).toBe('AUDIO_CAPTURE_ERROR')
    expect(result.current.error?.message).toBe('Hardware route lost')
    expect(result.current.isStreaming).toBe(false)
    expect(totalListenerCount()).toBe(0)

    await unmount()
  })

  it('supports pause and resume while streaming', async () => {
    const { result, unmount } = await renderHook(() => useOpusStream())

    await act(async () => {
      result.current.stream.pause()
      result.current.stream.resume()
    })
    expect(mockPauseStreaming).not.toHaveBeenCalled()
    expect(mockResumeStreaming).not.toHaveBeenCalled()

    await act(async () => {
      await result.current.stream.start()
    })

    await act(async () => {
      result.current.stream.pause()
    })
    expect(mockPauseStreaming).toHaveBeenCalledTimes(1)
    expect(result.current.isPaused).toBe(true)

    await act(async () => {
      result.current.stream.resume()
    })
    expect(mockResumeStreaming).toHaveBeenCalledTimes(1)
    expect(result.current.isPaused).toBe(false)

    await unmount()
  })

  it('serializes unmount teardown before a newly mounted hook starts native capture', async () => {
    let resolveUnmountStop!: () => void
    mockStopStreaming.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolveUnmountStop = resolve
        }),
    )

    const first = await renderHook(() => useOpusStream())
    await act(async () => {
      await first.result.current.stream.start()
    })
    expect(totalListenerCount()).toBeGreaterThan(0)

    await first.unmount()

    expect(mockStopStreaming).toHaveBeenCalledTimes(1)
    expect(totalListenerCount()).toBe(0)

    const second = await renderHook(() => useOpusStream())
    let secondStartPromise!: Promise<void>
    await act(async () => {
      secondStartPromise = second.result.current.stream.start()
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(mockStartStreaming).toHaveBeenCalledTimes(1)

    await act(async () => {
      resolveUnmountStop()
      await secondStartPromise
    })
    expect(mockStartStreaming).toHaveBeenCalledTimes(2)
    expect(second.result.current.isStreaming).toBe(true)

    await second.unmount()
  })
})
