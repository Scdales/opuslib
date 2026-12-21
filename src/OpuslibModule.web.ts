import type {
  AmplitudeEvent,
  AudioChunkEvent,
  AudioConfig,
  AudioEndEvent,
  AudioStartedEvent,
  ErrorEvent,
  OpuslibEvents,
  PermissionResponse,
  Subscription,
} from './Opuslib.types'

const UNSUPPORTED_MESSAGE =
  'Opuslib is not supported on web platform. Use iOS or Android.'

function unsupportedError(): Error & { code: string } {
  const err = new Error(UNSUPPORTED_MESSAGE) as Error & { code: string }
  err.code = 'UNSUPPORTED_PLATFORM'
  return err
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
