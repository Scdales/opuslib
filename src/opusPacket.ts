import type {
  OpusPacketBandwidth,
  OpusPacketInfo,
  OpusPacketMode,
} from './Opuslib.types'

const SILK_DURATIONS = [10, 20, 40, 60] as const
const HYBRID_DURATIONS = [10, 20] as const
const CELT_DURATIONS = [2.5, 5, 10, 20] as const
const MAX_FRAME_BYTES = 1275
const MAX_PACKET_DURATION_MS = 120

function configMode(config: number): OpusPacketMode {
  if (config < 12) return 'silk'
  if (config < 16) return 'hybrid'
  return 'celt'
}

function configBandwidth(config: number): OpusPacketBandwidth {
  if (config < 4) return 'narrowband'
  if (config < 8) return 'mediumband'
  if (config < 12) return 'wideband'
  if (config < 14) return 'superwideband'
  if (config < 16) return 'fullband'
  if (config < 20) return 'narrowband'
  if (config < 24) return 'wideband'
  if (config < 28) return 'superwideband'
  return 'fullband'
}

function configFrameDurationMs(config: number): number {
  if (config < 12) {
    return SILK_DURATIONS[config & 0x03] ?? 20
  }
  if (config < 16) {
    return HYBRID_DURATIONS[config & 0x01] ?? 20
  }
  return CELT_DURATIONS[config & 0x03] ?? 20
}

function parseFrameSize(
  packet: Uint8Array,
  offset: number,
  remaining: number,
): { size: number; bytesRead: number } | null {
  if (remaining < 1) {
    return null
  }
  const first = packet[offset]
  if (first === undefined) {
    return null
  }
  if (first < 252) {
    return { size: first, bytesRead: 1 }
  }
  if (remaining < 2) {
    return null
  }
  const second = packet[offset + 1]
  if (second === undefined) {
    return null
  }
  return { size: 4 * second + first, bytesRead: 2 }
}

export function inspectOpusPacket(packet: Uint8Array): OpusPacketInfo | null {
  const toc = packet[0]
  if (toc === undefined) {
    return null
  }

  const config = toc >> 3
  const channels: 1 | 2 = (toc & 0x04) !== 0 ? 2 : 1
  const frameCountCode = toc & 0x03
  const frameDurationMs = configFrameDurationMs(config)

  let offset = 1
  let remaining = packet.byteLength - 1
  let frameCount: number
  let lastSize = remaining

  if (frameCountCode === 0) {
    frameCount = 1
  } else if (frameCountCode === 1) {
    if ((remaining & 1) !== 0) {
      return null
    }
    frameCount = 2
    lastSize = remaining / 2
  } else if (frameCountCode === 2) {
    frameCount = 2
    const parsed = parseFrameSize(packet, offset, remaining)
    if (!parsed) {
      return null
    }
    offset += parsed.bytesRead
    remaining -= parsed.bytesRead
    if (parsed.size > remaining) {
      return null
    }
    lastSize = remaining - parsed.size
  } else {
    if (remaining < 1) {
      return null
    }
    const header = packet[offset]
    if (header === undefined) {
      return null
    }
    offset += 1
    remaining -= 1

    frameCount = header & 0x3f
    if (frameCount === 0 || frameDurationMs * frameCount > MAX_PACKET_DURATION_MS) {
      return null
    }

    if ((header & 0x40) !== 0) {
      let padByte: number
      do {
        if (remaining <= 0) {
          return null
        }
        const byte = packet[offset]
        if (byte === undefined) {
          return null
        }
        padByte = byte
        offset += 1
        remaining -= 1
        remaining -= padByte === 255 ? 254 : padByte
      } while (padByte === 255)
    }

    if (remaining < 0) {
      return null
    }

    const isVbr = (header & 0x80) !== 0
    if (isVbr) {
      let totalFrameBytes = remaining
      for (let i = 0; i < frameCount - 1; i++) {
        const parsed = parseFrameSize(packet, offset, remaining)
        if (!parsed) {
          return null
        }
        offset += parsed.bytesRead
        remaining -= parsed.bytesRead
        if (parsed.size > remaining) {
          return null
        }
        totalFrameBytes -= parsed.bytesRead + parsed.size
      }
      if (totalFrameBytes < 0) {
        return null
      }
      lastSize = totalFrameBytes
    } else {
      if (remaining % frameCount !== 0) {
        return null
      }
      lastSize = remaining / frameCount
    }
  }

  if (lastSize > MAX_FRAME_BYTES) {
    return null
  }

  const durationMs = frameDurationMs * frameCount
  if (durationMs > MAX_PACKET_DURATION_MS) {
    return null
  }

  return {
    config,
    mode: configMode(config),
    bandwidth: configBandwidth(config),
    channels,
    frameDurationMs,
    frameCount,
    durationMs,
    byteLength: packet.byteLength,
  }
}
