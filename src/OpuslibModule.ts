import { type NativeModule, requireNativeModule } from 'expo'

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
import {
  type RawAudioChunkEvent,
  normalizeAudioChunkEvent,
  validateAudioConfig,
} from './validation'

declare class OpuslibModuleType extends NativeModule<OpuslibEvents> {
  getPermissionsAsync(): Promise<PermissionResponse>
  requestPermissionsAsync(): Promise<PermissionResponse>
  startStreaming(config: AudioConfig): Promise<void>
  stopStreaming(): Promise<void>
  pauseStreaming(): void
  resumeStreaming(): void
}

const OpuslibModule = requireNativeModule<OpuslibModuleType>('Opuslib')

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
  eventName: keyof OpuslibEvents,
  listener: (event: any) => void,
): Subscription {
  if (eventName === 'audioChunk') {
    return OpuslibModule.addListener('audioChunk', (raw) => {
      listener(normalizeAudioChunkEvent(raw as unknown as RawAudioChunkEvent))
    })
  }
  return OpuslibModule.addListener(eventName, listener)
}

export default {
  getPermissionsAsync: (): Promise<PermissionResponse> =>
    OpuslibModule.getPermissionsAsync(),

  requestPermissionsAsync: (): Promise<PermissionResponse> =>
    OpuslibModule.requestPermissionsAsync(),

  startStreaming: async (config: AudioConfig): Promise<void> => {
    const validated = validateAudioConfig(config)
    return OpuslibModule.startStreaming(validated)
  },

  stopStreaming: (): Promise<void> => OpuslibModule.stopStreaming(),

  pauseStreaming: (): void => OpuslibModule.pauseStreaming(),

  resumeStreaming: (): void => OpuslibModule.resumeStreaming(),

  addListener,

  addAmplitudeListener: (
    listener: (event: AmplitudeEvent) => void,
  ): Subscription => OpuslibModule.addListener('amplitude', listener),

  addAudioStartedListener: (
    listener: (event: AudioStartedEvent) => void,
  ): Subscription => OpuslibModule.addListener('audioStarted', listener),

  addAudioEndListener: (
    listener: (event: AudioEndEvent) => void,
  ): Subscription => OpuslibModule.addListener('audioEnd', listener),

  addErrorListener: (listener: (event: ErrorEvent) => void): Subscription =>
    OpuslibModule.addListener('error', listener),
}
