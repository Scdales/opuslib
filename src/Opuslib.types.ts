export interface AudioConfig {
  sampleRate: number
  channels: number
  bitrate: number
  frameSize: number
  /** @deprecated Use `framesPerCallback` to control batching. */
  packetDuration?: number
  framesPerCallback?: number
  dredDuration?: number
  enableAmplitudeEvents?: boolean
  amplitudeEventInterval?: number
  enableAudioLevel?: boolean
  saveDebugAudio?: boolean
  iosAudioSession?: IOSAudioSessionConfig
}

export interface IOSAudioSessionConfig {
  category: 'record' | 'playAndRecord' | 'playback' | 'ambient'
  mode: 'default' | 'voiceChat' | 'measurement' | 'spokenAudio'
  options?: (
    | 'mixWithOthers'
    | 'defaultToSpeaker'
    | 'allowBluetooth'
    | 'allowAirPlay'
    | 'allowBluetoothA2DP'
  )[]
}

export interface OpusFrame {
  data: Uint8Array
  audioLevel?: number
}

export interface AudioChunkEvent {
  data: Uint8Array
  frames: OpusFrame[]
  timestamp: number
  sequenceNumber: number
  duration: number
  frameCount: number
}

export interface AmplitudeEvent {
  rms: number
  peak: number
  timestamp: number
}

export interface AudioStartedEvent {
  timestamp: number
  sampleRate: number
  channels: number
  bitrate: number
  frameSize: number
  preSkip: number
}

export interface AudioEndEvent {
  timestamp: number
  totalDuration: number
  /** @deprecated Use `totalCallbacks` or `totalFrames`. */
  totalPackets: number
  totalFrames: number
  totalCallbacks: number
}

export interface ErrorEvent {
  code: string
  message: string
}

export type PermissionStatus = 'granted' | 'denied' | 'undetermined'

export interface PermissionResponse {
  status: PermissionStatus
  granted: boolean
  canAskAgain: boolean
  expires: 'never' | number
}

export interface Subscription {
  remove: () => void
}

export type OpuslibEvents = {
  audioChunk: (event: AudioChunkEvent) => void
  amplitude: (event: AmplitudeEvent) => void
  audioStarted: (event: AudioStartedEvent) => void
  audioEnd: (event: AudioEndEvent) => void
  error: (event: ErrorEvent) => void
}
