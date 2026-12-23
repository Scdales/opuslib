import type { AudioChunkEvent, AudioConfig } from '../Opuslib.types'
import Opuslib from '../OpuslibModule'

jest.mock('expo', () => {
  const subscription = { remove: jest.fn() }
  const nativeModule = {
    getPermissionsAsync: jest.fn().mockResolvedValue({
      status: 'granted',
      granted: true,
      canAskAgain: false,
      expires: 'never',
    }),
    requestPermissionsAsync: jest.fn().mockResolvedValue({
      status: 'granted',
      granted: true,
      canAskAgain: false,
      expires: 'never',
    }),
    startStreaming: jest.fn().mockResolvedValue(undefined),
    stopStreaming: jest.fn().mockResolvedValue(undefined),
    pauseStreaming: jest.fn(),
    resumeStreaming: jest.fn(),
    createEncoder: jest.fn(() => ({
      handle: 1,
      sampleRate: 16000,
      channels: 1,
      bitrate: 24000,
      frameSize: 20,
      samplesPerFrame: 320,
      preSkip: 104,
    })),
    encodeEncoder: jest.fn(() => []),
    finishEncoder: jest.fn(() => []),
    cancelEncoder: jest.fn(),
    addListener: jest.fn(() => subscription),
  }
  return {
    NativeModule: class NativeModule {},
    requireNativeModule: jest.fn(() => nativeModule),
    __nativeModule: nativeModule,
    __subscription: subscription,
  }
})

const expoMock = jest.requireMock('expo') as {
  requireNativeModule: jest.Mock
  __nativeModule: {
    getPermissionsAsync: jest.Mock
    requestPermissionsAsync: jest.Mock
    startStreaming: jest.Mock
    stopStreaming: jest.Mock
    pauseStreaming: jest.Mock
    resumeStreaming: jest.Mock
    createEncoder: jest.Mock
    encodeEncoder: jest.Mock
    finishEncoder: jest.Mock
    cancelEncoder: jest.Mock
    addListener: jest.Mock
  }
  __subscription: { remove: jest.Mock }
}

const validConfig: AudioConfig = {
  sampleRate: 16000,
  channels: 1,
  bitrate: 24000,
  frameSize: 20,
}

describe('OpuslibModule (native wrapper)', () => {
  it('loads the native module registered as "Opuslib"', () => {
    jest.isolateModules(() => {
      require('../OpuslibModule')
    })
    expect(expoMock.requireNativeModule).toHaveBeenCalledWith('Opuslib')
  })

  describe('permissions', () => {
    it('delegates getPermissionsAsync to the native module', async () => {
      const response = await Opuslib.getPermissionsAsync()
      expect(expoMock.__nativeModule.getPermissionsAsync).toHaveBeenCalledTimes(
        1,
      )
      expect(response.granted).toBe(true)
    })

    it('delegates requestPermissionsAsync to the native module', async () => {
      const response = await Opuslib.requestPermissionsAsync()
      expect(
        expoMock.__nativeModule.requestPermissionsAsync,
      ).toHaveBeenCalledTimes(1)
      expect(response.status).toBe('granted')
    })
  })

  describe('streaming controls', () => {
    it('normalizes defaults before calling native startStreaming', async () => {
      await Opuslib.startStreaming(validConfig)
      expect(expoMock.__nativeModule.startStreaming).toHaveBeenCalledWith({
        sampleRate: 16000,
        channels: 1,
        bitrate: 24000,
        frameSize: 20,
        framesPerCallback: 1,
        dredDuration: 0,
      })
    })

    it('rejects stereo config before invoking native startStreaming', async () => {
      await expect(
        Opuslib.startStreaming({ ...validConfig, channels: 2 }),
      ).rejects.toThrow(RangeError)
      expect(expoMock.__nativeModule.startStreaming).not.toHaveBeenCalled()
    })

    it('rejects invalid frameSize before invoking native startStreaming', async () => {
      await expect(
        Opuslib.startStreaming({ ...validConfig, frameSize: 15 }),
      ).rejects.toThrow(RangeError)
      expect(expoMock.__nativeModule.startStreaming).not.toHaveBeenCalled()
    })

    it('delegates stopStreaming, pauseStreaming, and resumeStreaming', async () => {
      await Opuslib.stopStreaming()
      Opuslib.pauseStreaming()
      Opuslib.resumeStreaming()
      expect(expoMock.__nativeModule.stopStreaming).toHaveBeenCalledTimes(1)
      expect(expoMock.__nativeModule.pauseStreaming).toHaveBeenCalledTimes(1)
      expect(expoMock.__nativeModule.resumeStreaming).toHaveBeenCalledTimes(1)
    })

    it('propagates native rejections from startStreaming', async () => {
      expoMock.__nativeModule.startStreaming.mockRejectedValueOnce(
        new Error('mic permission denied'),
      )
      await expect(Opuslib.startStreaming(validConfig)).rejects.toThrow(
        'mic permission denied',
      )
    })
  })

  describe('event subscriptions', () => {
    it('normalizes ArrayBuffer audioChunk payloads to Uint8Array before delivering', () => {
      const received: AudioChunkEvent[] = []
      const sub = Opuslib.addListener('audioChunk', (event) => {
        received.push(event)
      })

      expect(sub).toBe(expoMock.__subscription)
      expect(expoMock.__nativeModule.addListener).toHaveBeenCalledWith(
        'audioChunk',
        expect.any(Function),
      )

      const nativeCallback = expoMock.__nativeModule.addListener.mock
        .calls[0][1] as (raw: unknown) => void
      const buf = new Uint8Array([0x78, 0x9a]).buffer
      nativeCallback({
        data: buf,
        frames: [{ data: buf }],
        timestamp: 1234,
        sequenceNumber: 0,
        duration: 20,
        frameCount: 1,
      })

      expect(received).toHaveLength(1)
      expect(received[0].data).toBeInstanceOf(Uint8Array)
      expect(Array.from(received[0].data)).toEqual([0x78, 0x9a])
      expect(received[0].frames[0].data).toBeInstanceOf(Uint8Array)
    })

    it('routes amplitude, audioStarted, audioEnd, and error listeners through both unified and dedicated helpers', () => {
      const amplitude = jest.fn()
      const started = jest.fn()
      const ended = jest.fn()
      const error = jest.fn()

      Opuslib.addListener('amplitude', amplitude)
      Opuslib.addListener('audioStarted', started)
      Opuslib.addListener('audioEnd', ended)
      Opuslib.addListener('error', error)
      Opuslib.addAmplitudeListener(amplitude)
      Opuslib.addAudioStartedListener(started)
      Opuslib.addAudioEndListener(ended)
      Opuslib.addErrorListener(error)

      expect(expoMock.__nativeModule.addListener).toHaveBeenCalledTimes(8)
      expect(expoMock.__nativeModule.addListener).toHaveBeenCalledWith(
        'amplitude',
        amplitude,
      )
      expect(expoMock.__nativeModule.addListener).toHaveBeenCalledWith(
        'audioStarted',
        started,
      )
      expect(expoMock.__nativeModule.addListener).toHaveBeenCalledWith(
        'audioEnd',
        ended,
      )
      expect(expoMock.__nativeModule.addListener).toHaveBeenCalledWith(
        'error',
        error,
      )
    })

    it('returns a subscription whose remove() is callable', () => {
      const sub = Opuslib.addErrorListener(jest.fn())
      sub.remove()
      expect(expoMock.__subscription.remove).toHaveBeenCalledTimes(1)
    })
  })

  describe('standalone encoder bridge', () => {
    it('validates defaults and normalizes ArrayBuffer payloads returned from encodeEncoder and finishEncoder', () => {
      const info = Opuslib.createEncoder({ bitrate: 32000 })
      expect(expoMock.__nativeModule.createEncoder).toHaveBeenCalledWith({
        sampleRate: 16000,
        channels: 1,
        bitrate: 32000,
        frameSize: 20,
        enableAudioLevel: false,
      })
      expect(info.handle).toBe(1)

      const encodedBuf = new Uint8Array([0x78, 0xaa]).buffer
      expoMock.__nativeModule.encodeEncoder.mockReturnValueOnce([
        { data: encodedBuf, audioLevel: 0.4 },
      ])
      const encoded = Opuslib.encodeEncoder(1, new Uint8Array(4))
      expect(encoded).toHaveLength(1)
      expect(encoded[0].data).toBeInstanceOf(Uint8Array)
      expect(Array.from(encoded[0].data)).toEqual([0x78, 0xaa])
      expect(encoded[0].audioLevel).toBe(0.4)

      const tailBuf = new Uint8Array([0x78, 0xbb]).buffer
      expoMock.__nativeModule.finishEncoder.mockReturnValueOnce([
        { data: tailBuf },
      ])
      const finished = Opuslib.finishEncoder(1)
      expect(finished).toHaveLength(1)
      expect(finished[0].data).toBeInstanceOf(Uint8Array)
      expect(Array.from(finished[0].data)).toEqual([0x78, 0xbb])

      Opuslib.cancelEncoder(1)
      expect(expoMock.__nativeModule.cancelEncoder).toHaveBeenCalledWith(1)
    })
  })
})
