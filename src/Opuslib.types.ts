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

export type OpusStreamPreset = 'speech'

export type OpusStreamErrorCode =
  | 'ALREADY_STREAMING'
  | 'PERMISSION_DENIED'
  | 'INVALID_AUDIO_CONFIG'
  | 'INVALID_PCM_DATA'
  | 'ENCODER_CLOSED'
  | 'AUDIO_CAPTURE_ERROR'
  | 'OPUS_ENCODING_ERROR'
  | 'STREAM_STOPPED_DURING_START'
  | 'UNSUPPORTED_PLATFORM'
  | 'UNKNOWN_ERROR'

export interface OpusPacket {
  data: Uint8Array
  packetIndex: number
  sampleOffset: number
  duration: number
  timestamp: number
  audioLevel?: number
}

export type OpusStreamConfigOverrides = Partial<
  Omit<AudioConfig, 'packetDuration' | 'dredDuration'>
>

export interface UseOpusStreamOptions extends OpusStreamConfigOverrides {
  preset?: OpusStreamPreset
  onPacket?: (packet: OpusPacket) => void
  onStarted?: (event: AudioStartedEvent) => void
  onEnd?: (event: AudioEndEvent) => void
  onAmplitude?: (event: AmplitudeEvent) => void
  onError?: (error: Error & { code: string }) => void
}

export interface OpusStreamHandle {
  start: (overrides?: OpusStreamConfigOverrides) => Promise<void>
  stop: () => Promise<AudioEndEvent | null>
  pause: () => void
  resume: () => void
}

export interface UseOpusStreamResult {
  stream: OpusStreamHandle
  isStreaming: boolean
  isPaused: boolean
  isStarting: boolean
  isStopping: boolean
  permission: PermissionResponse | null
  session: AudioStartedEvent | null
  error: (Error & { code: string }) | null
}

export type OpusPacketMode = 'silk' | 'hybrid' | 'celt'

export type OpusPacketBandwidth =
  | 'narrowband'
  | 'mediumband'
  | 'wideband'
  | 'superwideband'
  | 'fullband'

export interface OpusPacketInfo {
  config: number
  mode: OpusPacketMode
  bandwidth: OpusPacketBandwidth
  channels: 1 | 2
  frameDurationMs: number
  frameCount: number
  durationMs: number
  byteLength: number
}

export type Pcm16Input = Int16Array | Uint8Array | ArrayBuffer

export interface OpusEncoderConfig {
  sampleRate?: number
  channels?: number
  bitrate?: number
  frameSize?: number
  enableAudioLevel?: boolean
}

export interface ResolvedOpusEncoderConfig {
  sampleRate: number
  channels: number
  bitrate: number
  frameSize: number
  enableAudioLevel: boolean
}

export interface NativeEncoderSessionInfo {
  handle: number
  sampleRate: number
  channels: number
  bitrate: number
  frameSize: number
  samplesPerFrame: number
  preSkip: number
}

export interface OpusEncoder {
  readonly sampleRate: number
  readonly channels: number
  readonly bitrate: number
  readonly frameSize: number
  readonly samplesPerFrame: number
  readonly preSkip: number
  readonly closed: boolean
  encode(pcm16: Pcm16Input): OpusPacket[]
  finish(): OpusPacket[]
  cancel(): void
  close(): void
}
