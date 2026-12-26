# Changelog

All notable changes to this project are documented here. The format is based on
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project
follows [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.4.0] - 2026-12-25

### Added

- Standalone stateful PCM16 encoder (`createOpusEncoder`) for encoding existing
  mono little-endian PCM16 audio pipelines (`Int16Array`, `Uint8Array`,
  `ArrayBuffer`, including subarrays and `Buffer`-like `Uint8Array` subclasses)
  into raw RFC 6716 `OpusPacket` frames without microphone permissions or audio
  capture sessions.
- Native iOS (`ios/PcmEncoderSession.swift`) and Android
  (`android/src/main/java/expo/modules/opuslib/PcmEncoderSession.kt`) encoder
  sessions with cross-call frame buffering, silence-padded `finish()`,
  idempotent `cancel()` / `close()`, optional per-frame `audioLevel`, and
  automatic `OnDestroy` teardown.
- `validateEncoderConfig`, `DEFAULT_ENCODER_CONFIG`, and `toPcm16Bytes` helpers,
  plus PCM16 sample format documentation and an `expo-audio` (`useAudioStream`)
  integration example in `README.md`.
- Native Opus 1.6.1 C codec tests verifying bit-for-bit packet invariance and
  decoded duration across single-buffer, irregular-chunk, and single-sample
  feeding.

### Changed

- Extracted `OpusStreamError` into `src/errors.ts` so `createOpusEncoder` and
  the web stub have no React dependency, and shared `AudioLevelMeter` between
  live capture (`AudioProcessor`) and standalone encoding (`PcmEncoderSession`).
- Switched tag-triggered releases in `.github/workflows/release.yml` to
  `npm stage publish --provenance` with npm Trusted Publishing, upgraded CI
  actions to `v7`, gated macOS iOS CI runs on iOS-relevant file changes, and
  updated devDependencies within SDK 58.

## [0.3.1] - 2026-12-23

### Changed

- Refreshed `README.md` with an animated live speech streaming preview, a
  compatible Voice AI / STT receivers matrix, an EAS Build iOS `cmake` setup
  guide, and collapsible low-level API and troubleshooting sections.
- Deduplicated and expanded `package.json` npm discovery keywords.
- Upgraded CI workflows to `actions/checkout@v6`, `actions/setup-node@v6`, and
  `macos-latest`, and added tag-triggered npm provenance publishing and
  Dependabot configuration.

## [0.3.0] - 2026-12-21

### Migration Notes

- **`AudioChunkEvent.data` and `OpusFrame.data` are now typed as `Uint8Array`** (matching what Expo Modules Core already emits at runtime on iOS and Android). If your TypeScript helper expects `ArrayBuffer` (for example `sendBinary(data: ArrayBuffer)`), widen its signature to `ArrayBuffer | Uint8Array` or pass `data.buffer`.
- **Stereo (`channels: 2`) is now rejected** before native capture until interleaved stereo capture is implemented on both platforms.
- **Minimum peer dependencies:** Expo SDK `54+` (SDK `56+` requires iOS `16.4+`), React `18+`, React Native `0.76+`.

### Added

- `useOpusStream` React hook with the `'speech'` preset (`16 kHz` mono, `24 kbps`,
  `20 ms` frames, internal batching), per-packet `onPacket` callbacks (`data`,
  `packetIndex`, `sampleOffset`, `duration`, `audioLevel`), automatic permission
  and subscription management, single-active-stream protection (`OpusStreamError`),
  and flush-aware `stream.stop()`.
- `inspectOpusPacket()` RFC 6716 TOC header parser and upgraded `example/App.tsx`
  (live Opus vs PCM16 bandwidth savings, zero-credential local packet check, and
  optional `example/relay/` WebSocket transcription relay for inspect, xAI, and
  Deepgram Flux modes).
- Expo config plugin (`app.plugin.js`) to configure iOS `NSMicrophoneUsageDescription`
  and Android `RECORD_AUDIO` during `expo prebuild`.
- Cross-platform `getPermissionsAsync()` and `requestPermissionsAsync()` methods.
- `totalFrames` and `totalCallbacks` on `AudioEndEvent` (retaining `totalPackets`
  for backward compatibility).
- Runtime `AudioConfig` validation (`validateAudioConfig`) and `Uint8Array`
  normalization (`toUint8Array`) at the JS boundary.
- GitHub Actions CI covering JS lint/build/tests, tarball verification, host
  Opus 1.6.1 C codec roundtrip tests, Android JNI 16 KB alignment, and iOS
  `Opus.xcframework` builds.

### Changed

- Build and test against Expo SDK 58 and React Native 0.88. The package still
  supports apps on Expo SDK 54 and later.
- Apps on Expo SDK 56 or later need iOS 16.4. See the README.
- Document `AudioChunkEvent.data` and `OpusFrame.data` as `Uint8Array` (matching
  actual Expo Modules Core JSI output on iOS and Android) and normalize incoming
  binary payloads to `Uint8Array`.
- Mark `AudioConfig.packetDuration` optional/deprecated in favor of
  `framesPerCallback`, and default `dredDuration` to `0`.
- Publish using an explicit `package.json` `files` allowlist, exclude unused
  `opus-1.6.1/dnn/*_data.c` neural weights, tests, and docs from the npm tarball
  (reducing packed size by ~85%), and narrow `peerDependencies` minimums
  (`expo >= 54`, `react >= 18`, `react-native >= 0.76`).
- Cache `ios/opus-build/Opus.xcframework` in `ios/Opuslib.podspec`
  `prepare_command` keyed on podspec, Xcode SDK, and Opus source hashes so
  repeated `pod install` runs skip redundant CMake builds (set
  `OPUSLIB_FORCE_REBUILD=1` to force a rebuild).
- Remove unused scaffold `OpuslibView` files, duplicate `ios/opus_ctl_helpers.{c,h}`,
  and `:tvos` from `ios/Opuslib.podspec`.

### Fixed

- Reject stereo (`channels !== 1`) before native capture to prevent an
  out-of-bounds read in `opus_encode` until interleaved stereo capture is built.
- Fix iOS `AVAudioConverter` input buffer duplication during resampling,
  deactivate `AVAudioSession` on stop, recover `AVAudioEngine` properly after
  audio interruptions without overriding user pause, and fix startup/teardown
  races and structured `AudioStreamException` codes.
- Fix Android `AudioProcessor` `CountDownLatch` deadlock risk on init failure,
  replace boxed `ArrayList<Short>` shifting with reusable primitive buffers,
  add `RECORD_AUDIO` to `AndroidManifest.xml`, align Opus CTL settings with iOS
  (`VBR=1`, `complexity=10`), and add `OnDestroy` teardown on both platforms.
- Wire up `enableAmplitudeEvents` / `amplitude` event emission on both iOS and
  Android, emit `error` before `audioEnd` on fatal capture failure, and surface
  `opus_encode` errors instead of silently dropping frames.
- Fix listener leaks, stale state, and misleading DRED copy in `example/App.tsx`.
- `npm pack` no longer includes local native build output (`android/.cxx/`,
  `ios/opus-build/`) when the example app was built before packing.
- iOS device builds now link. The podspec built Opus for the iOS simulator
  only, so `ld` rejected `libopus.a` when building for an iPhone. Opus is now
  built for both and packaged as `Opus.xcframework`.

## [0.2.1]

### Fixed

- Align Android `libopuslib-jni.so` ELF load segments to 16 KB when built with
  NDK r27 or older. Consuming apps no longer need a linker override for this
  library. Encoding and audio transport are unchanged.

## [0.2.0]

This release is **fully backward compatible** — everything below is additive.
Existing code keeps working unchanged: `audioChunk` events still carry `data`,
and all the new config fields are optional.

### Fixed

- **Encoding no longer runs on the real-time audio thread.** Capture and Opus
  encoding now run on separate threads — the capture callback only converts and
  copies PCM, then hands it to a dedicated serial encoding thread that owns all
  encoder state. This removes the iOS crash that could occur when encoding on
  the audio render thread, and keeps the real-time audio path unblocked.
  (iOS: a serial `DispatchQueue`; Android: a `HandlerThread`.)
- **Flush on stop.** When you call `stopStreaming()`, any buffered tail of audio
  is padded with silence, encoded, and emitted before teardown — so the end of a
  session is no longer dropped.

### Added

- **`audioStarted` event** — fired once when streaming begins, from the encoding
  thread. Includes the active config and the Opus encoder `preSkip`
  (`OPUS_GET_LOOKAHEAD`) so a decoder knows how many samples to skip at the start
  of the stream.
- **`audioEnd` event** — fired once when streaming stops (after the flush above),
  with a session summary (`totalDuration`, `totalPackets`).
- **`framesPerCallback` config** — batch N independently-encoded Opus frames into
  a single `audioChunk` event to reduce bridge calls. Defaults to `1`.
- **`audioChunk.frames` / `duration` / `frameCount`** — `frames` is an array of
  independent, individually-decodable Opus packets (each with its own TOC byte;
  never concatenated). `audioChunk.data` is retained and equals `frames[0].data`.
- **`enableAudioLevel` config + `OpusFrame.audioLevel`** — opt-in per-frame audio
  level in `0.0–1.0` (RMS mapped through dBFS). Off by default.
- **`iosAudioSession` config (iOS only)** — customize the `AVAudioSession`
  category / mode / options (e.g. `playAndRecord`, `defaultToSpeaker`,
  `allowBluetooth`). Ignored on Android and web; omit to keep the default
  recording session.
- New helper methods `addAudioStartedListener()` and `addAudioEndListener()`,
  plus `audioStarted` / `audioEnd` overloads on `addListener()`.
- New exported types: `OpusFrame`, `AudioStartedEvent`, `AudioEndEvent`,
  `IOSAudioSessionConfig`.

### How to use the new features

```typescript
import Opuslib from 'opuslib'

// Lifecycle events
Opuslib.addAudioStartedListener((e) => {
  // e.preSkip — samples a decoder should skip at the start of the stream
  console.log(`started @ ${e.sampleRate}Hz, preSkip=${e.preSkip}`)
})
Opuslib.addAudioEndListener((e) => {
  console.log(`ended: ${e.totalPackets} packets over ${e.totalDuration}ms`)
})

// Per-frame audio level + frame batching
Opuslib.addListener('audioChunk', (e) => {
  // e.data still works (back-compat) === e.frames[0].data
  for (const frame of e.frames) {
    websocket.send(frame.data)        // each frame is an independent Opus packet
    meter(frame.audioLevel)           // present only when enableAudioLevel: true
  }
})

await Opuslib.startStreaming({
  sampleRate: 16000,
  channels: 1,
  bitrate: 24000,
  frameSize: 20,
  packetDuration: 100,
  framesPerCallback: 5,   // 5 independent frames per audioChunk (80% fewer bridge calls)
  enableAudioLevel: true, // populate frame.audioLevel
  // iOS-only: record + play, route to speaker
  iosAudioSession: {
    category: 'playAndRecord',
    mode: 'default',
    options: ['defaultToSpeaker', 'allowBluetooth'],
  },
})
```

### Migration notes

Nothing is required. To adopt the new behavior:

- Reading `event.data` keeps working. To consume batched frames, switch to
  iterating `event.frames` (with `framesPerCallback: 1`, the default, `frames`
  has exactly one entry equal to `data`).
- `framesPerCallback` supersedes `packetDuration` for deciding how many frames
  are grouped per event. `packetDuration` remains accepted for compatibility.

## [0.1.4]

### Changed

- Updated the vendored Opus codec from 1.6 to **1.6.1**.

## [0.1.2]

- Earlier published releases. See the Git history for details.
