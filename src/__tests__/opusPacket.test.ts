import { inspectOpusPacket } from '../opusPacket'

describe('inspectOpusPacket (RFC 6716 TOC and framing)', () => {
  it('returns null for an empty packet', () => {
    expect(inspectOpusPacket(new Uint8Array(0))).toBeNull()
  })

  it('parses a 20ms SILK wideband mono single-frame packet (config 9, TOC 0x48)', () => {
    const packet = new Uint8Array([0x48, 0x01, 0x02, 0x03])
    expect(inspectOpusPacket(packet)).toEqual({
      config: 9,
      mode: 'silk',
      bandwidth: 'wideband',
      channels: 1,
      frameDurationMs: 20,
      frameCount: 1,
      durationMs: 20,
      byteLength: 4,
    })
  })

  it('enforces the 1275-byte single-frame limit for code-0 packets', () => {
    const maxValid = new Uint8Array(1 + 1275)
    maxValid[0] = 0x48
    expect(inspectOpusPacket(maxValid)).toMatchObject({
      frameCount: 1,
      byteLength: 1276,
    })

    const tooLarge = new Uint8Array(1 + 1276)
    tooLarge[0] = 0x48
    expect(inspectOpusPacket(tooLarge)).toBeNull()
  })

  it('parses a 10ms SILK narrowband mono packet (config 0, TOC 0x00)', () => {
    const packet = new Uint8Array([0x00, 0xaa])
    expect(inspectOpusPacket(packet)).toEqual({
      config: 0,
      mode: 'silk',
      bandwidth: 'narrowband',
      channels: 1,
      frameDurationMs: 10,
      frameCount: 1,
      durationMs: 10,
      byteLength: 2,
    })
  })

  it('parses a 60ms SILK mediumband stereo packet (config 7, stereo bit set, TOC 0x3c)', () => {
    const packet = new Uint8Array([0x3c, 0x10, 0x20])
    expect(inspectOpusPacket(packet)).toEqual({
      config: 7,
      mode: 'silk',
      bandwidth: 'mediumband',
      channels: 2,
      frameDurationMs: 60,
      frameCount: 1,
      durationMs: 60,
      byteLength: 3,
    })
  })

  it('parses hybrid superwideband 10ms (config 12) and fullband 20ms (config 15)', () => {
    expect(inspectOpusPacket(new Uint8Array([12 << 3, 0xff]))).toMatchObject({
      config: 12,
      mode: 'hybrid',
      bandwidth: 'superwideband',
      frameDurationMs: 10,
      durationMs: 10,
    })
    expect(inspectOpusPacket(new Uint8Array([15 << 3, 0xff]))).toMatchObject({
      config: 15,
      mode: 'hybrid',
      bandwidth: 'fullband',
      frameDurationMs: 20,
      durationMs: 20,
    })
  })

  it('parses CELT 2.5ms narrowband (config 16) and 20ms fullband (config 31)', () => {
    expect(inspectOpusPacket(new Uint8Array([16 << 3, 0x01]))).toMatchObject({
      config: 16,
      mode: 'celt',
      bandwidth: 'narrowband',
      frameDurationMs: 2.5,
      durationMs: 2.5,
    })
    expect(inspectOpusPacket(new Uint8Array([31 << 3, 0x01]))).toMatchObject({
      config: 31,
      mode: 'celt',
      bandwidth: 'fullband',
      frameDurationMs: 20,
      durationMs: 20,
    })
  })

  it('validates code-1 even payload length and 1275-byte per-frame cap', () => {
    const valid = new Uint8Array([(9 << 3) | 1, 0x11, 0x22, 0x33, 0x44])
    expect(inspectOpusPacket(valid)).toMatchObject({
      frameCount: 2,
      durationMs: 40,
    })

    const oddLength = new Uint8Array([(9 << 3) | 1, 0x11, 0x22, 0x33])
    expect(inspectOpusPacket(oddLength)).toBeNull()

    const tooLargeCbr = new Uint8Array(1 + 2 * 1276)
    tooLargeCbr[0] = (9 << 3) | 1
    expect(inspectOpusPacket(tooLargeCbr)).toBeNull()
  })

  it('validates code-2 1-byte and 2-byte frame lengths, overflows, and caps', () => {
    expect(inspectOpusPacket(new Uint8Array([(9 << 3) | 2]))).toBeNull()

    expect(
      inspectOpusPacket(new Uint8Array([(9 << 3) | 2, 0x01, 0xaa, 0xbb])),
    ).toMatchObject({
      frameCount: 2,
      durationMs: 40,
    })

    expect(inspectOpusPacket(new Uint8Array([(9 << 3) | 2, 252]))).toBeNull()
    expect(
      inspectOpusPacket(new Uint8Array([(9 << 3) | 2, 100, 0xaa])),
    ).toBeNull()

    const twoByteLength = new Uint8Array(1 + 2 + 260 + 10)
    twoByteLength[0] = (9 << 3) | 2
    twoByteLength[1] = 252
    twoByteLength[2] = 2
    expect(inspectOpusPacket(twoByteLength)).toMatchObject({
      frameCount: 2,
      durationMs: 40,
    })

    const secondFrameTooLarge = new Uint8Array(1 + 1 + 1 + 1276)
    secondFrameTooLarge[0] = (9 << 3) | 2
    secondFrameTooLarge[1] = 1
    expect(inspectOpusPacket(secondFrameTooLarge)).toBeNull()
  })

  it('validates code-3 CBR, VBR, padding, 120ms boundary, and malformed headers', () => {
    const cbrValid = new Uint8Array([(9 << 3) | 3, 3, 1, 2, 3, 4, 5, 6])
    expect(inspectOpusPacket(cbrValid)).toMatchObject({
      frameCount: 3,
      durationMs: 60,
    })

    const cbrUneven = new Uint8Array([(9 << 3) | 3, 3, 1, 2])
    expect(inspectOpusPacket(cbrUneven)).toBeNull()

    const vbrValid = new Uint8Array([(9 << 3) | 3, 0x80 | 3, 2, 1, 1, 2, 3, 4])
    expect(inspectOpusPacket(vbrValid)).toMatchObject({
      frameCount: 3,
      durationMs: 60,
    })

    const vbrOverflow = new Uint8Array([(9 << 3) | 3, 0x80 | 2, 10, 1, 2])
    expect(inspectOpusPacket(vbrOverflow)).toBeNull()

    const paddedCbr = new Uint8Array([(9 << 3) | 3, 0x40 | 2, 2, 1, 2, 0, 0])
    expect(inspectOpusPacket(paddedCbr)).toMatchObject({
      frameCount: 2,
      durationMs: 40,
    })

    const truncatedPadding = new Uint8Array([(9 << 3) | 3, 0x40 | 1])
    expect(inspectOpusPacket(truncatedPadding)).toBeNull()

    const paddingOverflow = new Uint8Array([(9 << 3) | 3, 0x40 | 1, 5, 0, 0])
    expect(inspectOpusPacket(paddingOverflow)).toBeNull()

    const maxCeltFrames = new Uint8Array(2 + 48)
    maxCeltFrames[0] = (16 << 3) | 3
    maxCeltFrames[1] = 48
    expect(inspectOpusPacket(maxCeltFrames)).toMatchObject({
      frameCount: 48,
      durationMs: 120,
    })

    const over120msCelt = new Uint8Array(2 + 49)
    over120msCelt[0] = (16 << 3) | 3
    over120msCelt[1] = 49
    expect(inspectOpusPacket(over120msCelt)).toBeNull()

    expect(inspectOpusPacket(new Uint8Array([(9 << 3) | 3, 0]))).toBeNull()
    expect(inspectOpusPacket(new Uint8Array([(9 << 3) | 3, 7, 1]))).toBeNull()
    expect(inspectOpusPacket(new Uint8Array([(9 << 3) | 3]))).toBeNull()
  })
})
