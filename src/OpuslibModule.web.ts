import { OpusStreamError } from './errors'
import type {
  AmplitudeEvent,
  AudioChunkEvent,
  AudioConfig,
  AudioEndEvent,
  AudioStartedEvent,
  ErrorEvent,
  NativeEncoderSessionInfo,
  OpusEncoderConfig,
  OpusFrame,
  OpuslibEvents,
  PermissionResponse,
  Subscription,
} from './Opuslib.types'

const UNSUPPORTED_MESSAGE =
  'Opuslib is not supported on web platform. Use iOS or Android.'

function unsupportedError(): OpusStreamError {
  return new OpusStreamError('UNSUPPORTED_PLATFORM', UNSUPPORTED_MESSAGE)
}

const noopSubscription = (): Subscription => ({
  remove: () => {},
})

function addListener(
  eventName: 'audioChunk',
  listener: (event: AudioChunkEvent) => void,
): Subscription
function addListener(
  eventName: 'amplitude',
  listener: (event: AmplitudeEvent) => void,
): Subscription
function addListener(
  eventName: 'audioStarted',
  listener: (event: AudioStartedEvent) => void,
): Subscription
function addListener(
  eventName: 'audioEnd',
  listener: (event: AudioEndEvent) => void,
): Subscription
function addListener(
  eventName: 'error',
  listener: (event: ErrorEvent) => void,
): Subscription
function addListener(
  _eventName: keyof OpuslibEvents,
  _listener: (event: any) => void,
): Subscription {
  return noopSubscription()
}

export default {
  getPermissionsAsync: async (): Promise<PermissionResponse> => {
    throw unsupportedError()
  },

  requestPermissionsAsync: async (): Promise<PermissionResponse> => {
    throw unsupportedError()
  },

  startStreaming: async (_config: AudioConfig): Promise<void> => {
    throw unsupportedError()
  },

  stopStreaming: async (): Promise<void> => {
    throw unsupportedError()
  },

  pauseStreaming: (): void => {
    throw unsupportedError()
  },

  resumeStreaming: (): void => {
    throw unsupportedError()
  },

  createEncoder: (_config?: OpusEncoderConfig): NativeEncoderSessionInfo => {
    throw unsupportedError()
  },

  encodeEncoder: (_handle: number, _pcmBytes: Uint8Array): OpusFrame[] => {
    throw unsupportedError()
  },

  finishEncoder: (_handle: number): OpusFrame[] => {
    throw unsupportedError()
  },

  cancelEncoder: (_handle: number): void => {
    throw unsupportedError()
  },

  addListener,

  addAmplitudeListener: (
    _listener: (event: AmplitudeEvent) => void,
  ): Subscription => noopSubscription(),

  addAudioStartedListener: (
    _listener: (event: AudioStartedEvent) => void,
  ): Subscription => noopSubscription(),

  addAudioEndListener: (
    _listener: (event: AudioEndEvent) => void,
  ): Subscription => noopSubscription(),

  addErrorListener: (_listener: (event: ErrorEvent) => void): Subscription =>
    noopSubscription(),
}
