import { OpusStreamError } from './errors'
import type {
  OpusEncoder,
  OpusEncoderConfig,
  OpusFrame,
  OpusPacket,
  Pcm16Input,
} from './Opuslib.types'
import Opuslib from './OpuslibModule'
import { toPcm16Bytes } from './validation'

const encoderFinalizer =
  typeof FinalizationRegistry !== 'undefined'
    ? new FinalizationRegistry<number>((handle) => {
        try {
          Opuslib.cancelEncoder(handle)
        } catch {
        }
      })
    : null

export function createOpusEncoder(config: OpusEncoderConfig = {}): OpusEncoder {
  const session = Opuslib.createEncoder(config)

  const handle = session.handle
  const sampleRate = session.sampleRate
  const channels = session.channels
  const bitrate = session.bitrate
  const frameSize = session.frameSize
  const samplesPerFrame = session.samplesPerFrame
  const preSkip = session.preSkip

  let closed = false
  let packetIndex = 0
  const unregisterToken = {}

  const toPackets = (frames: OpusFrame[]): OpusPacket[] => {
    if (frames.length === 0) {
      return []
    }
    const timestamp = Date.now()
    return frames.map((frame) => {
      const index = packetIndex
      packetIndex += 1
      const packet: OpusPacket = {
        data: frame.data,
        packetIndex: index,
        sampleOffset: index * samplesPerFrame,
        duration: frameSize,
        timestamp,
      }
      if (frame.audioLevel !== undefined) {
        packet.audioLevel = frame.audioLevel
      }
      return packet
    })
  }

  const encoder: OpusEncoder = {
    get sampleRate() {
      return sampleRate
    },
    get channels() {
      return channels
    },
    get bitrate() {
      return bitrate
    },
    get frameSize() {
      return frameSize
    },
    get samplesPerFrame() {
      return samplesPerFrame
    },
    get preSkip() {
      return preSkip
    },
    get closed() {
      return closed
    },

    encode(pcm16: Pcm16Input): OpusPacket[] {
      if (closed) {
        throw new OpusStreamError(
          'ENCODER_CLOSED',
          'Opus encoder is already closed.',
        )
      }
      const bytes = toPcm16Bytes(pcm16)
      if (bytes.byteLength === 0) {
        return []
      }
      const frames = Opuslib.encodeEncoder(handle, bytes)
      return toPackets(frames)
    },

    finish(): OpusPacket[] {
      if (closed) {
        throw new OpusStreamError(
          'ENCODER_CLOSED',
          'Opus encoder is already closed.',
        )
      }
      closed = true
      encoderFinalizer?.unregister(unregisterToken)
      const frames = Opuslib.finishEncoder(handle)
      return toPackets(frames)
    },

    cancel(): void {
      if (closed) {
        return
      }
      closed = true
      encoderFinalizer?.unregister(unregisterToken)
      Opuslib.cancelEncoder(handle)
    },

    close(): void {
      encoder.cancel()
    },
  }

  encoderFinalizer?.register(encoder, handle, unregisterToken)

  return encoder
}
