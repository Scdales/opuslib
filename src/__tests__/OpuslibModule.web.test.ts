import type { AudioConfig } from '../Opuslib.types'
import OpuslibWeb from '../OpuslibModule.web'

const UNSUPPORTED =
  'Opuslib is not supported on web platform. Use iOS or Android.'

const config: AudioConfig = {
  sampleRate: 16000,
  channels: 1,
  bitrate: 24000,
  frameSize: 20,
}

describe('OpuslibModule (web stub)', () => {
  it('rejects permission and streaming async methods with the unsupported-platform error', async () => {
    await expect(OpuslibWeb.getPermissionsAsync()).rejects.toThrow(UNSUPPORTED)
    await expect(OpuslibWeb.requestPermissionsAsync()).rejects.toThrow(
      UNSUPPORTED,
    )
    await expect(OpuslibWeb.startStreaming(config)).rejects.toThrow(UNSUPPORTED)
    await expect(OpuslibWeb.stopStreaming()).rejects.toThrow(UNSUPPORTED)
  })

  it('throws synchronously from pauseStreaming and resumeStreaming', () => {
    expect(() => OpuslibWeb.pauseStreaming()).toThrow(UNSUPPORTED)
    expect(() => OpuslibWeb.resumeStreaming()).toThrow(UNSUPPORTED)
  })

  it('returns removable no-op subscriptions from every listener', () => {
    const noop = () => {}
    const subscriptions = [
      OpuslibWeb.addListener('audioChunk', noop),
      OpuslibWeb.addAmplitudeListener(noop),
      OpuslibWeb.addAudioStartedListener(noop),
      OpuslibWeb.addAudioEndListener(noop),
      OpuslibWeb.addErrorListener(noop),
    ]
    for (const sub of subscriptions) {
      expect(typeof sub.remove).toBe('function')
      expect(() => sub.remove()).not.toThrow()
    }
  })
})
