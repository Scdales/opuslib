import { useEffect, useMemo, useRef, useState } from 'react'

import type {
  AudioConfig,
  AudioEndEvent,
  AudioStartedEvent,
  OpusPacket,
  OpusStreamConfigOverrides,
  OpusStreamErrorCode,
  OpusStreamHandle,
  OpusStreamPreset,
  PermissionResponse,
  Subscription,
  UseOpusStreamOptions,
  UseOpusStreamResult,
} from './Opuslib.types'
import Opuslib from './OpuslibModule'
import { validateAudioConfig } from './validation'

export const OPUS_STREAM_PRESETS: Readonly<
  Record<OpusStreamPreset, Readonly<AudioConfig>>
> = {
  speech: {
    sampleRate: 16000,
    channels: 1,
    bitrate: 24000,
    frameSize: 20,
    framesPerCallback: 5,
  },
}

const STOP_END_FALLBACK_MS = 2000

const OPTIONAL_CONFIG_KEYS = [
  'enableAudioLevel',
  'enableAmplitudeEvents',
  'amplitudeEventInterval',
  'saveDebugAudio',
  'iosAudioSession',
] as const

export class OpusStreamError extends Error {
  readonly code: OpusStreamErrorCode | (string & {})

  constructor(code: OpusStreamErrorCode | (string & {}), message: string) {
    super(message)
    this.name = 'OpusStreamError'
    this.code = code
    Object.setPrototypeOf(this, new.target.prototype)
  }
}

function toOpusStreamError(err: unknown): OpusStreamError {
  if (err instanceof OpusStreamError) {
    return err
  }
  if (err instanceof RangeError) {
    return new OpusStreamError('INVALID_AUDIO_CONFIG', err.message)
  }
  if (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    'message' in err &&
    typeof (err as { code: unknown }).code === 'string' &&
    typeof (err as { message: unknown }).message === 'string'
  ) {
    const coded = err as { code: string; message: string }
    return new OpusStreamError(coded.code, coded.message)
  }
  if (err instanceof Error) {
    return new OpusStreamError('UNKNOWN_ERROR', err.message)
  }
  return new OpusStreamError('UNKNOWN_ERROR', String(err))
}

let nextInstanceId = 1
let activeStreamInstanceId: number | null = null
let pendingNativeTeardown: Promise<void> | null = null

interface Deferred<T> {
  promise: Promise<T>
  resolve: (value: T) => void
  reject: (reason?: unknown) => void
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

type StreamPhase = 'idle' | 'starting' | 'streaming' | 'stopping'

function resolveAudioConfig(
  options: UseOpusStreamOptions,
  overrides?: OpusStreamConfigOverrides,
): AudioConfig {
  const presetName = options.preset ?? 'speech'
  const base = OPUS_STREAM_PRESETS[presetName]
  if (!base) {
    throw new OpusStreamError(
      'INVALID_AUDIO_CONFIG',
      `Unsupported stream preset "${String(presetName)}".`,
    )
  }

  const merged: AudioConfig = {
    sampleRate: overrides?.sampleRate ?? options.sampleRate ?? base.sampleRate,
    channels: overrides?.channels ?? options.channels ?? base.channels,
    bitrate: overrides?.bitrate ?? options.bitrate ?? base.bitrate,
    frameSize: overrides?.frameSize ?? options.frameSize ?? base.frameSize,
    framesPerCallback:
      overrides?.framesPerCallback ??
      options.framesPerCallback ??
      base.framesPerCallback,
  }

  for (const key of OPTIONAL_CONFIG_KEYS) {
    const value = overrides?.[key] ?? options[key]
    if (value !== undefined) {
      ;(merged as unknown as Record<string, unknown>)[key] = value
    }
  }

  if (
    merged.enableAmplitudeEvents === undefined &&
    options.onAmplitude !== undefined
  ) {
    merged.enableAmplitudeEvents = true
  }

  return validateAudioConfig(merged)
}

export function useOpusStream(
  options: UseOpusStreamOptions = {},
): UseOpusStreamResult {
  const [phase, setPhase] = useState<StreamPhase>('idle')
  const [isPaused, setIsPaused] = useState(false)
  const [permission, setPermission] = useState<PermissionResponse | null>(null)
  const [session, setSession] = useState<AudioStartedEvent | null>(null)
  const [error, setError] = useState<OpusStreamError | null>(null)

  const instanceIdRef = useRef<number | null>(null)
  if (instanceIdRef.current === null) {
    instanceIdRef.current = nextInstanceId++
  }

  const optionsRef = useRef(options)
  optionsRef.current = options

  const sessionGenRef = useRef(0)
  const phaseRef = useRef<StreamPhase>('idle')
  const isPausedRef = useRef(false)
  const mountedRef = useRef(true)
  const subscriptionsRef = useRef<Subscription[]>([])
  const packetIndexRef = useRef(0)
  const samplesPerFrameRef = useRef(320)
  const frameDurationMsRef = useRef(20)
  const stopRequestedDuringStartRef = useRef(false)
  const nativeStartPromiseRef = useRef<Promise<void> | null>(null)
  const nativeStartSucceededRef = useRef(false)
  const nativeStartInvokedRef = useRef(false)
  const nativeStopSettledRef = useRef(false)
  const endedEventRef = useRef<AudioEndEvent | null>(null)
  const endReceivedRef = useRef(false)
  const stopDeferredRef = useRef<Deferred<AudioEndEvent | null> | null>(null)
  const stopFallbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const clearStopFallbackTimer = () => {
    if (stopFallbackTimerRef.current !== null) {
      clearTimeout(stopFallbackTimerRef.current)
      stopFallbackTimerRef.current = null
    }
  }

  const removeSubscriptions = () => {
    for (const sub of subscriptionsRef.current) {
      sub.remove()
    }
    subscriptionsRef.current = []
  }

  const releaseOwnership = () => {
    if (activeStreamInstanceId === instanceIdRef.current) {
      activeStreamInstanceId = null
    }
  }

  const updatePhase = (next: StreamPhase) => {
    phaseRef.current = next
    if (mountedRef.current) {
      setPhase(next)
    }
  }

  const updatePaused = (next: boolean) => {
    isPausedRef.current = next
    if (mountedRef.current) {
      setIsPaused(next)
    }
  }

  const reportError = (streamError: OpusStreamError) => {
    if (mountedRef.current) {
      setError(streamError)
    }
    try {
      optionsRef.current.onError?.(streamError)
    } catch {
    }
  }

  const takeStopDeferred = (): Deferred<AudioEndEvent | null> | null => {
    clearStopFallbackTimer()
    const deferred = stopDeferredRef.current
    stopDeferredRef.current = null
    nativeStopSettledRef.current = false
    endedEventRef.current = null
    endReceivedRef.current = false
    return deferred
  }

  const finishStopDeferred = (event: AudioEndEvent | null) => {
    takeStopDeferred()?.resolve(event)
  }

  const rejectStopDeferred = (reason: OpusStreamError) => {
    takeStopDeferred()?.reject(reason)
  }

  const teardownToIdle = () => {
    clearStopFallbackTimer()
    removeSubscriptions()
    releaseOwnership()
    nativeStartPromiseRef.current = null
    nativeStartSucceededRef.current = false
    nativeStartInvokedRef.current = false
    stopRequestedDuringStartRef.current = false
    updatePaused(false)
    updatePhase('idle')
  }

  const scheduleNativeTeardown = (startPromise: Promise<void> | null) => {
    const run = (
      startPromise
        ? startPromise.then(
            () => Opuslib.stopStreaming(),
            () => {},
          )
        : Opuslib.stopStreaming()
    )
      .catch(() => {})
      .finally(() => {
        if (pendingNativeTeardown === run) {
          pendingNativeTeardown = null
        }
      })
    pendingNativeTeardown = run
  }

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      sessionGenRef.current += 1
      const ownsStream = activeStreamInstanceId === instanceIdRef.current
      const startPromise = nativeStartPromiseRef.current
      const hadNativeStart = nativeStartInvokedRef.current
      stopRequestedDuringStartRef.current = true
      clearStopFallbackTimer()
      removeSubscriptions()
      releaseOwnership()
      phaseRef.current = 'idle'
      isPausedRef.current = false
      nativeStartPromiseRef.current = null
      nativeStartSucceededRef.current = false
      nativeStartInvokedRef.current = false
      finishStopDeferred(null)
      if (ownsStream && hadNativeStart) {
        scheduleNativeTeardown(startPromise)
      }
    }
  }, [])

  const stream = useMemo<OpusStreamHandle>(() => {
    const start = async (overrides?: OpusStreamConfigOverrides): Promise<void> => {
      const instanceId = instanceIdRef.current!

      if (phaseRef.current !== 'idle' || activeStreamInstanceId !== null) {
        const busyError = new OpusStreamError(
          'ALREADY_STREAMING',
          'An Opus audio stream is already active.',
        )
        reportError(busyError)
        throw busyError
      }

      let config: AudioConfig
      try {
        config = resolveAudioConfig(optionsRef.current, overrides)
      } catch (err) {
        const configError = toOpusStreamError(err)
        reportError(configError)
        throw configError
      }

      const gen = sessionGenRef.current + 1
      sessionGenRef.current = gen
      activeStreamInstanceId = instanceId
      stopRequestedDuringStartRef.current = false
      nativeStartPromiseRef.current = null
      nativeStartSucceededRef.current = false
      nativeStartInvokedRef.current = false
      nativeStopSettledRef.current = false
      endedEventRef.current = null
      endReceivedRef.current = false
      packetIndexRef.current = 0
      frameDurationMsRef.current = config.frameSize
      samplesPerFrameRef.current = Math.round(
        (config.sampleRate * config.frameSize) / 1000,
      )

      if (mountedRef.current) {
        setError(null)
        setSession(null)
      }
      updatePaused(false)
      updatePhase('starting')

      let handledInTry = false

      const abortIfStopped = () => {
        if (
          stopRequestedDuringStartRef.current ||
          !mountedRef.current ||
          sessionGenRef.current !== gen
        ) {
          if (sessionGenRef.current === gen) {
            teardownToIdle()
            finishStopDeferred(null)
          }
          handledInTry = true
          throw new OpusStreamError(
            'STREAM_STOPPED_DURING_START',
            'Stream was stopped before microphone capture started.',
          )
        }
      }

      try {
        let perm = await Opuslib.getPermissionsAsync()
        if (mountedRef.current && sessionGenRef.current === gen) {
          setPermission(perm)
        }
        abortIfStopped()

        if (!perm.granted) {
          perm = await Opuslib.requestPermissionsAsync()
          if (mountedRef.current && sessionGenRef.current === gen) {
            setPermission(perm)
          }
        }
        abortIfStopped()

        if (!perm.granted) {
          teardownToIdle()
          const deniedError = new OpusStreamError(
            'PERMISSION_DENIED',
            'Microphone permission was not granted.',
          )
          reportError(deniedError)
          handledInTry = true
          throw deniedError
        }

        if (pendingNativeTeardown) {
          await pendingNativeTeardown
          abortIfStopped()
        }

        removeSubscriptions()

        const startedSub = Opuslib.addAudioStartedListener((event) => {
          if (sessionGenRef.current !== gen) return
          frameDurationMsRef.current = event.frameSize
          samplesPerFrameRef.current = Math.round(
            (event.sampleRate * event.frameSize) / 1000,
          )
          if (mountedRef.current) {
            setSession(event)
          }
          optionsRef.current.onStarted?.(event)
        })

        const chunkSub = Opuslib.addListener('audioChunk', (event) => {
          if (sessionGenRef.current !== gen) return
          const duration = frameDurationMsRef.current
          const samplesPerFrame = samplesPerFrameRef.current
          for (const frame of event.frames) {
            const packetIndex = packetIndexRef.current
            packetIndexRef.current += 1
            const packet: OpusPacket = {
              data: frame.data,
              packetIndex,
              sampleOffset: packetIndex * samplesPerFrame,
              duration,
              timestamp: event.timestamp,
            }
            if (frame.audioLevel !== undefined) {
              packet.audioLevel = frame.audioLevel
            }
            try {
              optionsRef.current.onPacket?.(packet)
            } catch (err) {
              reportError(toOpusStreamError(err))
            }
          }
        })

        const endSub = Opuslib.addAudioEndListener((event) => {
          if (sessionGenRef.current !== gen) return
          endReceivedRef.current = true
          endedEventRef.current = event
          removeSubscriptions()
          nativeStartInvokedRef.current = false
          nativeStartSucceededRef.current = false
          stopRequestedDuringStartRef.current = false
          updatePaused(false)

          const stopWaitingForNative =
            stopDeferredRef.current !== null && !nativeStopSettledRef.current

          if (!stopWaitingForNative) {
            releaseOwnership()
            updatePhase('idle')
          }

          try {
            optionsRef.current.onEnd?.(event)
          } finally {
            if (!stopWaitingForNative && stopDeferredRef.current !== null) {
              finishStopDeferred(event)
            }
          }
        })

        const errorSub = Opuslib.addErrorListener((event) => {
          if (sessionGenRef.current !== gen) return
          reportError(new OpusStreamError(event.code, event.message))
        })

        const subs: Subscription[] = [startedSub, chunkSub, endSub, errorSub]
        if (config.enableAmplitudeEvents && optionsRef.current.onAmplitude) {
          subs.push(
            Opuslib.addAmplitudeListener((event) => {
              if (sessionGenRef.current !== gen) return
              optionsRef.current.onAmplitude?.(event)
            }),
          )
        }
        subscriptionsRef.current = subs

        nativeStartInvokedRef.current = true
        const startPromise = Opuslib.startStreaming(config)
        nativeStartPromiseRef.current = startPromise
        try {
          await startPromise
          if (sessionGenRef.current === gen) {
            nativeStartSucceededRef.current = true
          }
        } finally {
          if (nativeStartPromiseRef.current === startPromise) {
            nativeStartPromiseRef.current = null
          }
        }

        if (
          stopRequestedDuringStartRef.current ||
          !mountedRef.current ||
          sessionGenRef.current !== gen
        ) {
          handledInTry = true
          throw new OpusStreamError(
            'STREAM_STOPPED_DURING_START',
            'Stream was stopped while starting.',
          )
        }

        if ((phaseRef.current as StreamPhase) === 'starting') {
          updatePhase('streaming')
        }
      } catch (err) {
        const streamError = toOpusStreamError(err)
        if (!handledInTry && sessionGenRef.current === gen) {
          const ended = endedEventRef.current
          teardownToIdle()
          finishStopDeferred(ended)
          reportError(streamError)
        }
        throw streamError
      }
    }

    const stop = async (): Promise<AudioEndEvent | null> => {
      if (stopDeferredRef.current) {
        return stopDeferredRef.current.promise
      }

      if (phaseRef.current === 'idle') {
        return null
      }

      const gen = sessionGenRef.current
      const deferred = createDeferred<AudioEndEvent | null>()
      stopDeferredRef.current = deferred
      stopRequestedDuringStartRef.current = true
      nativeStopSettledRef.current = false
      updatePhase('stopping')

      if (!nativeStartInvokedRef.current) {
        return deferred.promise
      }

      const inFlightStart = nativeStartPromiseRef.current
      if (inFlightStart) {
        await inFlightStart.catch(() => {})
        if (sessionGenRef.current !== gen || stopDeferredRef.current !== deferred) {
          return deferred.promise
        }
        if (!nativeStartSucceededRef.current) {
          const ended = endedEventRef.current
          teardownToIdle()
          finishStopDeferred(ended)
          return deferred.promise
        }
      }

      try {
        await Opuslib.stopStreaming()
        if (sessionGenRef.current !== gen || stopDeferredRef.current !== deferred) {
          return deferred.promise
        }
        nativeStopSettledRef.current = true
        if (endReceivedRef.current) {
          const ended = endedEventRef.current
          teardownToIdle()
          finishStopDeferred(ended)
        } else {
          clearStopFallbackTimer()
          stopFallbackTimerRef.current = setTimeout(() => {
            if (
              sessionGenRef.current !== gen ||
              stopDeferredRef.current !== deferred
            ) {
              return
            }
            teardownToIdle()
            finishStopDeferred(null)
          }, STOP_END_FALLBACK_MS)
        }
      } catch (err) {
        if (sessionGenRef.current !== gen || stopDeferredRef.current !== deferred) {
          return deferred.promise
        }
        const streamError = toOpusStreamError(err)
        teardownToIdle()
        rejectStopDeferred(streamError)
        reportError(streamError)
      }

      return deferred.promise
    }

    const pause = (): void => {
      if (phaseRef.current !== 'streaming' || isPausedRef.current) {
        return
      }
      Opuslib.pauseStreaming()
      updatePaused(true)
    }

    const resume = (): void => {
      if (phaseRef.current !== 'streaming' || !isPausedRef.current) {
        return
      }
      Opuslib.resumeStreaming()
      updatePaused(false)
    }

    return { start, stop, pause, resume }
  }, [])

  return {
    stream,
    isStreaming: phase === 'streaming',
    isPaused,
    isStarting: phase === 'starting',
    isStopping: phase === 'stopping',
    permission,
    session,
    error,
  }
}
