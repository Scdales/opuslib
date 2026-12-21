import { WebSocket, WebSocketServer } from 'ws'

const PORT = Number(process.env.PORT ?? 8787)
const PROVIDER = (process.env.PROVIDER ?? 'inspect').toLowerCase()
const SAMPLE_RATE = Number(process.env.SAMPLE_RATE ?? 16000)
const MAX_PENDING_FRAMES = 50
const SUPPORTED_PROVIDERS = new Set(['inspect', 'xai', 'deepgram'])

if (!SUPPORTED_PROVIDERS.has(PROVIDER)) {
  console.error(
    `Unsupported PROVIDER="${PROVIDER}". Use one of: inspect, xai, deepgram.`,
  )
  process.exit(1)
}

const SILK_DURATIONS = [10, 20, 40, 60]
const HYBRID_DURATIONS = [10, 20]
const CELT_DURATIONS = [2.5, 5, 10, 20]
const MAX_FRAME_BYTES = 1275
const MAX_PACKET_DURATION_MS = 120

function toBuffer(data) {
  if (Buffer.isBuffer(data)) return data
  if (Array.isArray(data)) return Buffer.concat(data)
  return Buffer.from(data)
}

function parseFrameSize(buf, offset, remaining) {
  if (remaining < 1) return null
  const first = buf[offset]
  if (first < 252) return { size: first, bytesRead: 1 }
  if (remaining < 2) return null
  return { size: 4 * buf[offset + 1] + first, bytesRead: 2 }
}

function inspectOpusFrame(buf) {
  if (!buf || buf.length === 0) return null
  const toc = buf[0]
  const config = toc >> 3
  const channels = (toc & 0x04) !== 0 ? 2 : 1
  const code = toc & 0x03
  const mode = config < 12 ? 'silk' : config < 16 ? 'hybrid' : 'celt'
  const frameDurationMs =
    config < 12
      ? SILK_DURATIONS[config & 0x03]
      : config < 16
        ? HYBRID_DURATIONS[config & 0x01]
        : CELT_DURATIONS[config & 0x03]

  let offset = 1
  let remaining = buf.length - 1
  let frameCount
  let lastSize = remaining

  if (code === 0) {
    frameCount = 1
  } else if (code === 1) {
    if ((remaining & 1) !== 0) return null
    frameCount = 2
    lastSize = remaining / 2
  } else if (code === 2) {
    frameCount = 2
    const parsed = parseFrameSize(buf, offset, remaining)
    if (!parsed) return null
    offset += parsed.bytesRead
    remaining -= parsed.bytesRead
    if (parsed.size > remaining) return null
    lastSize = remaining - parsed.size
  } else {
    if (remaining < 1) return null
    const header = buf[offset++]
    remaining -= 1
    frameCount = header & 0x3f
    if (frameCount === 0 || frameDurationMs * frameCount > MAX_PACKET_DURATION_MS) {
      return null
    }
    if ((header & 0x40) !== 0) {
      let padByte
      do {
        if (remaining <= 0) return null
        padByte = buf[offset++]
        remaining -= 1
        remaining -= padByte === 255 ? 254 : padByte
      } while (padByte === 255)
    }
    if (remaining < 0) return null
    if ((header & 0x80) !== 0) {
      let totalFrameBytes = remaining
      for (let i = 0; i < frameCount - 1; i++) {
        const parsed = parseFrameSize(buf, offset, remaining)
        if (!parsed) return null
        offset += parsed.bytesRead
        remaining -= parsed.bytesRead
        if (parsed.size > remaining) return null
        totalFrameBytes -= parsed.bytesRead + parsed.size
      }
      if (totalFrameBytes < 0) return null
      lastSize = totalFrameBytes
    } else {
      if (remaining % frameCount !== 0) return null
      lastSize = remaining / frameCount
    }
  }

  if (lastSize > MAX_FRAME_BYTES) return null
  const durationMs = frameDurationMs * frameCount
  if (durationMs > MAX_PACKET_DURATION_MS) return null
  return { mode, channels, durationMs }
}

function sendJson(ws, payload) {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload))
  }
}

function createUpstream() {
  if (PROVIDER === 'xai') {
    const apiKey = process.env.XAI_API_KEY
    if (!apiKey) {
      throw new Error('XAI_API_KEY is required when PROVIDER=xai')
    }
    const url = process.env.UPSTREAM_URL ?? 'wss://api.x.ai/v1/stt?encoding=opus'
    return new WebSocket(url, {
      headers: { Authorization: `Bearer ${apiKey}` },
    })
  }

  if (PROVIDER === 'deepgram') {
    const apiKey = process.env.DEEPGRAM_API_KEY
    if (!apiKey) {
      throw new Error('DEEPGRAM_API_KEY is required when PROVIDER=deepgram')
    }
    const model = process.env.DEEPGRAM_MODEL ?? 'flux-general-en'
    const url =
      process.env.UPSTREAM_URL ??
      `wss://api.deepgram.com/v2/listen?model=${encodeURIComponent(model)}&encoding=opus&sample_rate=${SAMPLE_RATE}`
    return new WebSocket(url, {
      headers: { Authorization: `Token ${apiKey}` },
    })
  }

  throw new Error(`Unsupported provider: ${PROVIDER}`)
}

function forwardUpstreamMessage(client, raw) {
  try {
    const msg = JSON.parse(raw.toString())
    if (PROVIDER === 'xai') {
      const text = msg.text ?? msg.transcript ?? ''
      if (!text) return
      const isFinal = Boolean(msg.is_final ?? msg.final ?? msg.type === 'final')
      sendJson(client, { type: isFinal ? 'final' : 'partial', text })
      return
    }

    if (PROVIDER === 'deepgram') {
      const text =
        msg.transcript ??
        msg.channel?.alternatives?.[0]?.transcript ??
        ''
      if (!text) return
      const isFinal =
        msg.event === 'EndOfTurn' ||
        msg.is_final === true ||
        msg.speech_final === true
      sendJson(client, { type: isFinal ? 'final' : 'partial', text })
    }
  } catch {
  }
}

const wss = new WebSocketServer({ port: PORT })

wss.on('connection', (client) => {
  client.on('error', () => {})

  let packetCount = 0
  let totalBytes = 0
  let validCount = 0
  let totalDurationMs = 0

  if (PROVIDER === 'inspect') {
    sendJson(client, {
      type: 'status',
      message: 'Connected in local inspect mode (no API key required).',
    })

    client.on('message', (data, isBinary) => {
      if (!isBinary) {
        try {
          const ctrl = JSON.parse(data.toString())
          if (ctrl.type === 'end') {
            sendJson(client, {
              type: 'status',
              message: `Session complete: ${validCount}/${packetCount} valid Opus packets (${totalBytes} bytes, ${(totalDurationMs / 1000).toFixed(2)}s).`,
            })
            client.close()
          }
        } catch {
        }
        return
      }

      const buf = toBuffer(data)
      packetCount += 1
      totalBytes += buf.length
      const info = inspectOpusFrame(buf)
      if (info) {
        validCount += 1
        totalDurationMs += info.durationMs
      }

      if (packetCount % 10 === 0) {
        sendJson(client, {
          type: 'status',
          message: `Inspect relay received ${validCount}/${packetCount} valid Opus packets (${totalBytes} bytes).`,
        })
      }
    })

    return
  }

  let upstream
  try {
    upstream = createUpstream()
  } catch (err) {
    sendJson(client, {
      type: 'error',
      message: err instanceof Error ? err.message : String(err),
    })
    client.close()
    return
  }

  const pending = []
  let endRequested = false

  upstream.on('open', () => {
    if (endRequested) {
      pending.length = 0
      upstream.close()
      return
    }
    sendJson(client, {
      type: 'status',
      message: `Connected to ${PROVIDER} streaming transcription.`,
    })
    while (pending.length > 0 && upstream.readyState === WebSocket.OPEN) {
      upstream.send(pending.shift())
    }
  })

  upstream.on('message', (raw) => {
    forwardUpstreamMessage(client, raw)
  })

  upstream.on('error', (err) => {
    sendJson(client, {
      type: 'error',
      message: `Upstream ${PROVIDER} error: ${err.message}`,
    })
  })

  upstream.on('close', () => {
    if (client.readyState === WebSocket.OPEN) {
      client.close()
    }
  })

  client.on('message', (data, isBinary) => {
    if (!isBinary) {
      try {
        const ctrl = JSON.parse(data.toString())
        if (ctrl.type === 'end') {
          endRequested = true
          if (upstream.readyState === WebSocket.OPEN) {
            upstream.close()
          } else if (upstream.readyState === WebSocket.CONNECTING) {
            pending.length = 0
            upstream.terminate()
          }
        }
      } catch {
      }
      return
    }

    const buf = toBuffer(data)
    if (upstream.readyState === WebSocket.OPEN) {
      upstream.send(buf)
    } else if (upstream.readyState === WebSocket.CONNECTING) {
      if (pending.length >= MAX_PENDING_FRAMES) {
        pending.shift()
      }
      pending.push(buf)
    }
  })

  client.on('close', () => {
    endRequested = true
    pending.length = 0
    if (
      upstream.readyState === WebSocket.OPEN ||
      upstream.readyState === WebSocket.CONNECTING
    ) {
      upstream.close()
    }
  })
})

console.log(
  `opuslib example relay listening on ws://0.0.0.0:${PORT} (PROVIDER=${PROVIDER})`,
)
