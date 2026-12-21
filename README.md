# opuslib

**Stream microphone audio as raw Opus 1.6.1 packets in Expo and React Native on iOS and Android.**

[![CI](https://github.com/Scdales/opuslib/actions/workflows/ci.yml/badge.svg)](https://github.com/Scdales/opuslib/actions/workflows/ci.yml)
[![npm version](https://img.shields.io/npm/v/opuslib.svg)](https://www.npmjs.com/package/opuslib)
[![npm downloads](https://img.shields.io/npm/dm/opuslib.svg)](https://www.npmjs.com/package/opuslib)
[![License: MIT](https://img.shields.io/npm/l/opuslib.svg)](https://opensource.org/licenses/MIT)

> **Requires an Expo Development Build (or bare React Native).** Because `opuslib` compiles vendored C/Swift/Kotlin code from Opus 1.6.1 source, it does not run in Expo Go.

```tsx
import { useOpusStream } from 'opuslib';

const { stream, isStreaming, error } = useOpusStream({
  preset: 'speech', // 16 kHz mono, 24 kbps, 20 ms frames (~91% smaller than raw PCM16)
  onPacket: ({ data }) => socket.send(data),
});

// Start capture (checks/requests microphone permission automatically)
await stream.start();

// Stop capture (resolves after the final flushed packet and audioEnd are delivered)
await stream.stop();
```

See the runnable [example app](example/App.tsx) (live Opus vs PCM16 byte counter + zero-credential RFC 6716 packet check) and the optional [live transcription WebSocket relay](example/relay/README.md) for xAI and Deepgram Flux.

### Compatibility Matrix

| Requirement | Supported | Notes |
| --- | --- | --- |
| Expo SDK | `54` - `58` | Tested against SDK 58; SDK 56+ requires iOS 16.4+ |
| React Native | `0.76+` | Tested against `0.88.2` |
| React | `18+` | Tested against `19.3` |
| iOS | `15.1+` | `Opus.xcframework` (`arm64` device + `arm64`/`x86_64` simulator); requires `cmake` (`brew install cmake`) |
| Android | API `24+` | `arm64-v8a`, `armeabi-v7a`, `x86_64` with 16 KB ELF alignment |
| Web | Not supported | JS stub throws an explicit unsupported error |

---
## Story

Created as I had a need for real-time voice communication in a React Native app. Figured it could be useful to share with the community as it's a popular format for moving realtime audio over the internet!

---

## Features

- **Opus 1.6.1** - Latest codec version compiled from the [official source](https://opus-codec.org/downloads/)
- **`useOpusStream` hook** - Speech preset (16 kHz mono, 24 kbps, 20 ms), automatic permission handling, per-packet callbacks, and flush-aware `stop()`
- **Low Latency** - Real-time encoding with minimal overhead
- **Native Performance** - Direct C/C++ integration, no JavaScript encoding
- **Thread-safe encoding** - Capture and Opus encoding run on separate threads, so the real-time audio thread is never blocked
- **Audio level metering** - Optional per-frame level (0.0-1.0) via `enableAudioLevel`
- **Lifecycle events** - `audioStarted` / `audioEnd` with session metadata, plus flush-on-stop so no trailing audio is lost
- **High Quality** - 24kbps achieves excellent speech quality (~91% smaller than 16 kHz mono PCM16)
- **Cross-Platform** - iOS and Android with a consistent API
- **Zero Dependencies** - Self-contained with vendored Opus source
- **Configurable** - Bitrate, sample rate, frame size, frame batching
- **Event-Based** - Stream encoded audio chunks via events or the `useOpusStream` hook

### Why Opus 1.6.1?

Opus is the gold standard for real-time voice applications:
- **Better compression** than AAC, MP3, or Vorbis at low bitrates
- **Lower latency** than other codecs (as low as 5ms)
- **Royalty-free** and open source
- **Internet standard** (RFC 6716) used by Discord, WhatsApp, WebRTC

---

## Installation

```bash
# Using npm
npm install opuslib

# Using yarn
yarn add opuslib

# Using pnpm
pnpm add opuslib
```

### Additional Setup

#### For Expo Projects

```bash
npx expo install opuslib
```

Add the config plugin to `app.json` (or `app.config.ts`) so `expo prebuild` configures microphone permissions on iOS and Android:

```json
{
  "expo": {
    "plugins": [
      [
        "opuslib",
        {
          "microphonePermission": "Allow $(PRODUCT_NAME) to access your microphone.",
          "recordAudioAndroid": true
        }
      ]
    ]
  }
}
```

Set `microphonePermission: false` to skip modifying `Info.plist`, or `recordAudioAndroid: false` to block `android.permission.RECORD_AUDIO` from being merged into the Android manifest.

Then rebuild your native projects:

```bash
npx expo prebuild
```

#### For React Native CLI

```bash
# iOS
cd ios && pod install && cd ..

# Android - no additional steps needed
```

---

## Quick Start

### Recommended: `useOpusStream` Hook

`useOpusStream` wraps the low-level API with a `'speech'` preset (`16 kHz` mono, `24 kbps`, `20 ms` frames, internal batching of `5` frames per native callback), automatic permission checks, subscription cleanup on stop/unmount, and a flush-aware `stream.stop()`.

```tsx
import { useOpusStream } from 'opuslib';

function Recorder({ socket }: { socket: WebSocket }) {
  const { stream, isStreaming, isPaused, error } = useOpusStream({
    preset: 'speech',
    enableAudioLevel: true,
    onPacket: ({ data, packetIndex, sampleOffset, duration, audioLevel }) => {
      // data is a Uint8Array containing one complete raw Opus packet
      socket.send(data);
    },
  });

  // stream.start() validates config, checks/requests permission, and begins capture.
  // stream.stop() resolves with AudioEndEvent only after trailing flushed packets arrive.
}
```

### Low-Level Event API

The default export (`Opuslib`) remains available if you prefer managing subscriptions outside React:

```typescript
import Opuslib, { type Subscription } from 'opuslib';

let subscriptions: Subscription[] = [];

function cleanup() {
  for (const sub of subscriptions) sub.remove();
  subscriptions = [];
}

async function startRecording() {
  const permission = await Opuslib.requestPermissionsAsync();
  if (!permission.granted) {
    console.error('Microphone permission denied');
    return;
  }

  cleanup();

  subscriptions = [
    Opuslib.addListener('audioChunk', (event) => {
      for (const frame of event.frames) {
        // frame.data is a Uint8Array containing one independent raw Opus packet
        console.log(`Received ${frame.data.byteLength} bytes of Opus audio`);
      }
    }),
    Opuslib.addAudioEndListener((event) => {
      console.log(`Ended: ${event.totalFrames} frames in ${event.totalDuration}ms`);
      cleanup();
    }),
    Opuslib.addErrorListener((event) => {
      console.error(`Error [${event.code}]: ${event.message}`);
    }),
  ];

  try {
    await Opuslib.startStreaming({
      sampleRate: 16000,
      channels: 1,
      bitrate: 24000,
      frameSize: 20,
      framesPerCallback: 5,
    });
  } catch (error) {
    cleanup();
    throw error;
  }
}

async function stopRecording() {
  await Opuslib.stopStreaming();
}
```

---

## API Reference

### Hook: `useOpusStream(options?)`

```typescript
const {
  stream,      // { start(overrides?), stop(), pause(), resume() }
  isStreaming, // boolean
  isPaused,    // boolean
  isStarting,  // boolean
  isStopping,  // boolean
  permission,  // PermissionResponse | null
  session,     // AudioStartedEvent | null (includes preSkip)
  error,       // OpusStreamError | null (Error with string .code)
} = useOpusStream({
  preset: 'speech', // 16 kHz mono, 24 kbps, 20 ms, framesPerCallback: 5
  onPacket: (packet: OpusPacket) => {},
  onStarted: (event: AudioStartedEvent) => {},
  onEnd: (event: AudioEndEvent) => {},
  onAmplitude: (event: AmplitudeEvent) => {},
  onError: (error: OpusStreamError) => {},
});
```

Each `onPacket` call receives one complete, independently decodable Opus packet:

```typescript
interface OpusPacket {
  data: Uint8Array;
  packetIndex: number;   // 0-based monotonically increasing index
  sampleOffset: number;  // sample offset at the configured sampleRate
  duration: number;      // frame duration in milliseconds
  timestamp: number;     // capture callback timestamp in ms
  audioLevel?: number;   // 0.0-1.0 when enableAudioLevel is true
}
```

Attempting to start a second concurrent stream rejects with an `OpusStreamError` whose `code` is `'ALREADY_STREAMING'`. `stream.stop()` resolves with the `AudioEndEvent` only after native capture finishes flushing and all trailing packets have been passed to `onPacket`.

### Helper: `inspectOpusPacket(packet: Uint8Array)`

Parses the RFC 6716 Table-of-Contents (TOC) byte of a raw Opus packet without needing a decoder:

```typescript
import { inspectOpusPacket } from 'opuslib';

const info = inspectOpusPacket(packet.data);
// { config, mode: 'silk' | 'hybrid' | 'celt', bandwidth, channels: 1 | 2, frameDurationMs, frameCount, durationMs, byteLength }
```

### Low-Level Methods

#### `getPermissionsAsync(): Promise<PermissionResponse>` / `requestPermissionsAsync(): Promise<PermissionResponse>`

Check or request microphone permission on both iOS and Android.

```typescript
interface PermissionResponse {
  status: 'granted' | 'denied' | 'undetermined';
  granted: boolean;
  canAskAgain: boolean;
  expires: 'never' | number;
}
```

---

#### `startStreaming(config: AudioConfig): Promise<void>`

Start audio capture and Opus encoding.

**Parameters:**
```typescript
interface AudioConfig {
  sampleRate: number;               // Sample rate in Hz (8000, 12000, 16000, 24000, 48000)
  channels: number;                 // Number of channels (1 = mono; stereo is not yet supported)
  bitrate: number;                  // Target bitrate in bits/second (500-512000, e.g. 24000)
  frameSize: number;                // Frame duration in ms (2.5, 5, 10, 20, 40, 60)
  packetDuration?: number;          // Deprecated: use framesPerCallback instead
  framesPerCallback?: number;       // Opus frames batched per audioChunk event (1-1000, default: 1)
  dredDuration?: number;            // Reserved for future DRED support (0-1000, default: 0; DRED is currently disabled)
  enableAmplitudeEvents?: boolean;  // Enable amplitude monitoring (default: false)
  amplitudeEventInterval?: number;  // Amplitude update interval in ms (default: 16)
  enableAudioLevel?: boolean;       // Per-frame audio level (0.0-1.0) on each OpusFrame (default: false)
  saveDebugAudio?: boolean;         // Save raw PCM to a file for debugging (development only)
  iosAudioSession?: {               // iOS AVAudioSession config (iOS only; ignored elsewhere)
    category: 'record' | 'playAndRecord' | 'playback' | 'ambient';
    mode: 'default' | 'voiceChat' | 'measurement' | 'spokenAudio';
    options?: Array<'mixWithOthers' | 'defaultToSpeaker' | 'allowBluetooth' | 'allowAirPlay' | 'allowBluetoothA2DP'>;
  };
}
```

> **Backward compatibility:** `packetDuration` remains accepted as an optional field. `framesPerCallback`, `enableAudioLevel`, and `iosAudioSession` are optional.

**Recommended Settings for Speech:**
```typescript
{
  sampleRate: 16000,     // 16 kHz - optimal for speech
  channels: 1,           // Mono
  bitrate: 24000,        // 24 kbps - clear speech quality
  frameSize: 20,         // 20ms - standard for real-time
  framesPerCallback: 5,  // 5 independent 20ms packets per callback
}
```

**Throws:** `RangeError` for invalid config, or native coded error (`ALREADY_STREAMING`, `PERMISSION_DENIED`, `INVALID_AUDIO_CONFIG`, `AUDIO_CAPTURE_ERROR`, `OPUS_ENCODING_ERROR`).

---

#### `stopStreaming(): Promise<void>`

Stop audio capture and encoding, release resources.

---

#### `pauseStreaming(): void`

Pause audio capture (keeps resources allocated). Call `resumeStreaming()` to continue.

---

#### `resumeStreaming(): void`

Resume audio capture after calling `pauseStreaming()`.

---

### Events

#### `audioChunk`

Emitted when an encoded Opus packet is ready.

```typescript
Opuslib.addListener('audioChunk', (event: AudioChunkEvent) => {
  // event.data: Uint8Array - First frame's Opus packet (back-compat; = frames[0].data)
  // event.frames: OpusFrame[] - Independent Opus packets (one per encoded frame)
  // event.timestamp: number - Capture timestamp in milliseconds
  // event.sequenceNumber: number - Event sequence number (starts at 0)
  // event.duration: number - Total duration in ms (frameSize * frameCount)
  // event.frameCount: number - Number of frames in this event

  // Each frame is an independent, decodable Opus packet:
  for (const frame of event.frames) {
    websocket.send(frame.data);
    // frame.audioLevel?: number - present only when enableAudioLevel is true
  }
});
```

**Event Data:**
```typescript
interface OpusFrame {
  data: Uint8Array;          // Independent Opus packet (one opus_encode() output, own TOC byte)
  audioLevel?: number;       // Per-frame level 0.0-1.0 (only when enableAudioLevel is true)
}

interface AudioChunkEvent {
  data: Uint8Array;          // First frame's packet, kept for backward compatibility (= frames[0].data)
  frames: OpusFrame[];       // Independent Opus packets (single entry unless framesPerCallback > 1)
  timestamp: number;         // Milliseconds since epoch
  sequenceNumber: number;    // Incrementing event counter
  duration: number;          // Total duration in ms (frameSize * frameCount)
  frameCount: number;        // Number of Opus frames (= frames.length)
}
```

> With the default `framesPerCallback` of 1, `frames` has a single entry and
> `data === frames[0].data`, so existing `event.data` consumers are unaffected.
> Frames are **never** concatenated — each is independently decodable.

---

#### `audioStarted`

Emitted once when streaming starts. Carries the active config and the Opus
encoder `preSkip` (lookahead) so a decoder knows how many samples to skip at the
beginning of the stream.

```typescript
Opuslib.addAudioStartedListener((event: AudioStartedEvent) => {
  console.log(`Started: ${event.sampleRate}Hz, preSkip=${event.preSkip}`);
});
// or: Opuslib.addListener('audioStarted', (event) => { ... })
```

**Event Data:**
```typescript
interface AudioStartedEvent {
  timestamp: number;   // Milliseconds since epoch
  sampleRate: number;  // Actual sample rate in Hz
  channels: number;    // Number of channels
  bitrate: number;     // Configured bitrate in bits/second
  frameSize: number;   // Frame duration in milliseconds
  preSkip: number;     // Encoder lookahead in samples (decoder should skip these)
}
```

---

#### `audioEnd`

Emitted once when streaming stops, after the final buffered audio has been
flushed (the trailing partial frame is padded with silence so no audio is lost).

```typescript
Opuslib.addAudioEndListener((event: AudioEndEvent) => {
  console.log(`Ended: ${event.totalDuration}ms, ${event.totalFrames} frames`);
});
// or: Opuslib.addListener('audioEnd', (event) => { ... })
```

**Event Data:**
```typescript
interface AudioEndEvent {
  timestamp: number;       // Milliseconds since epoch
  totalDuration: number;   // Total session duration in milliseconds
  totalPackets: number;    // Deprecated alias for totalCallbacks
  totalFrames: number;     // Total Opus frames encoded and emitted during the session
  totalCallbacks: number;  // Total audioChunk callbacks emitted during the session
}
```

---

#### `amplitude`

Emitted periodically with audio amplitude data (requires `enableAmplitudeEvents: true`).

```typescript
Opuslib.addAmplitudeListener((event: AmplitudeEvent) => {
  // event.rms: number - Root mean square amplitude (0.0 - 1.0)
  // event.peak: number - Peak amplitude (0.0 - 1.0)
  // event.timestamp: number - Milliseconds since epoch
});
```

**Event Data:**
```typescript
interface AmplitudeEvent {
  rms: number;       // RMS amplitude (useful for average volume)
  peak: number;      // Peak amplitude (useful for clipping detection)
  timestamp: number; // Milliseconds since epoch
}
```

---

#### `error`

Emitted when an error occurs during recording.

```typescript
Opuslib.addErrorListener((event: ErrorEvent) => {
  console.error(`Error: ${event.message}`);
});
```

**Event Data:**
```typescript
interface ErrorEvent {
  code: string;      // Error code (e.g., "AUDIO_CAPTURE_ERROR", "OPUS_ENCODING_ERROR")
  message: string;   // Human-readable error message
}
```

---

## Platform Notes

### iOS

- **Minimum iOS Version:** 15.1+. Apps on Expo SDK 56 or later need iOS 16.4+, because Expo SDK 56 raised its own minimum.
- **Audio Session:** Defaults to the `record` category with `measurement` mode (pure recording, system audio processing disabled). Override it per-session with the optional `iosAudioSession` config — e.g. for simultaneous playback or Bluetooth/speaker routing:
  ```typescript
  await Opuslib.startStreaming({
    sampleRate: 24000, channels: 1, bitrate: 24000, frameSize: 20, framesPerCallback: 5,
    iosAudioSession: {
      category: 'playAndRecord',           // record + play at the same time
      mode: 'default',                     // enable AGC / echo cancellation
      options: ['defaultToSpeaker', 'allowBluetooth'],
    },
  });
  ```

  | `category` | Behavior |
  |------------|----------|
  | `record` | Pure recording (default) |
  | `playAndRecord` | Record and play simultaneously |
  | `playback` | Playback only |
  | `ambient` | Mix with other audio without interrupting it |

  | `mode` | Behavior |
  |--------|----------|
  | `measurement` | Disable system audio processing (default) |
  | `default` | Enable AGC, echo cancellation, etc. |
  | `voiceChat` | Optimized for voice calls |
  | `spokenAudio` | Optimized for spoken content |

  | `options[]` | Behavior |
  |-------------|----------|
  | `mixWithOthers` | Allow mixing with other audio apps |
  | `defaultToSpeaker` | Route to speaker instead of earpiece |
  | `allowBluetooth` | Allow Bluetooth HFP devices |
  | `allowAirPlay` | Allow AirPlay output |
  | `allowBluetoothA2DP` | Allow Bluetooth A2DP (high-quality audio) |
- **Permissions:** Add to `app.json`:
  ```json
  {
    "expo": {
      "ios": {
        "infoPlist": {
          "NSMicrophoneUsageDescription": "This app needs microphone access to record audio."
        }
      }
    }
  }
  ```

### Android

- **Minimum SDK:** API 24 (Android 7.0)
- **Permissions:** Automatically added to manifest via library manifest merge (and Expo config plugin). Request at runtime:
  ```typescript
  import Opuslib from 'opuslib';

  const { granted } = await Opuslib.requestPermissionsAsync();
  ```

---

## Platform Support & Capabilities

| Capability | iOS | Android | Web |
| --- | --- | --- | --- |
| Live mono microphone capture (`channels: 1`) | Supported | Supported | Not supported |
| Sample rates (`8`, `12`, `16`, `24`, `48` kHz) | Supported | Supported | Not supported |
| Frame sizes (`2.5`, `5`, `10`, `20`, `40`, `60` ms) | Supported | Supported | Not supported |
| Frame batching (`framesPerCallback`) | Supported | Supported | Not supported |
| Per-frame `audioLevel` & `amplitude` events | Supported | Supported | Not supported |
| Stereo capture (`channels: 2`) | Rejected | Rejected | Not supported |
| DRED packet recovery (`dredDuration`) | Disabled (`-DOPUS_DRED=OFF`) | Disabled (`-DOPUS_DRED=OFF`) | Not supported |

**Minimum requirements:** Expo SDK 54+ (Expo SDK 56+ requires iOS 16.4+), React Native 0.76+, iOS 15.1+, Android API 24+.

---

## Troubleshooting

### iOS: "Microphone permission not granted"

Add `NSMicrophoneUsageDescription` to your `Info.plist` or `app.json`:

```json
{
  "expo": {
    "ios": {
      "infoPlist": {
        "NSMicrophoneUsageDescription": "We need microphone access to record audio."
      }
    }
  }
}
```

### Android: "Microphone permission not granted"

Request permission at runtime:

```typescript
import Opuslib from 'opuslib';

const { granted } = await Opuslib.requestPermissionsAsync();
```

### Build Errors on iOS

Clean and reinstall pods:

```bash
cd ios
rm -rf Pods Podfile.lock opus-build
pod install
cd ..
```

### Build Errors on Android

Clean Gradle caches:

```bash
cd android
./gradlew clean
rm -rf .cxx build
cd ..
```

---

## Technical Details

Capture and encoding run on **separate threads**. The capture thread only reads
PCM, converts it, and copies the samples onto a dedicated serial encoding
thread; all Opus encoder state and `opus_encode()` calls happen there. This
keeps the real-time audio thread unblocked and avoids encoding on it.

```
Capture thread                      Encoding thread (serial)
  |  read PCM (AVAudioEngine / AudioRecord)
  |  convert + copy ----- post ----> append to pending buffer
  |                                  while (>= one frame) opus_encode() -> frame
  |                                  per-frame audioLevel (if enabled)
  |                                  batch framesPerCallback -> emit audioChunk
  |  (stop) ------------- flush ---> pad silence + encode tail -> emit audioEnd
```

**iOS:**
- AVAudioEngine for audio capture (48kHz PCM)
- Custom resampler (48kHz → 16kHz)
- Dedicated serial `DispatchQueue` for Opus encoding and event dispatch
- Opus 1.6.1 encoder (native C via Swift)
- Objective-C wrapper for CTL operations
- Event emission via Expo modules

**Android:**
- AudioRecord for audio capture (16kHz PCM)
- Dedicated `HandlerThread` for Opus encoding and event dispatch
- JNI wrapper for Opus 1.6.1 C library
- Event emission via Expo modules

### Opus Build Configuration

The module compiles Opus 1.6.1 from source with the following CMake flags:

```cmake
-DCMAKE_BUILD_TYPE=Release
-DOPUS_DRED=OFF                    # DRED disabled (future feature)
-DOPUS_BUILD_SHARED_LIBRARY=OFF    # Static linking
-DOPUS_BUILD_TESTING=OFF           # No tests
-DOPUS_BUILD_PROGRAMS=OFF          # No CLI tools
```

**iOS:** Built as `Opus.xcframework` (`iphoneos` arm64 + `iphonesimulator` arm64/x86_64). Requires `cmake` on the build host (`brew install cmake`).
**Android:** Built for `arm64-v8a`, `armeabi-v7a`, and `x86_64` with 16 KB ELF LOAD alignment.

---

## Contributing

Contributions are welcome! Please read our [Contributing Guidelines](CONTRIBUTING.md) before submitting PRs.

### Development Setup

```bash
# Clone the repository
git clone https://github.com/scdales/opuslib.git
cd opuslib

# Install dependencies
npm install

# Build TypeScript
npm run build

# Run example app
cd example
npm install
npx expo run:ios    # or run:android
```

### Running Tests

```bash
npm test
```

---

## License

MIT License. See [LICENSE](LICENSE) for details.

This package vendors the official [Opus 1.6.1](https://opus-codec.org/) C source tree under `opus-1.6.1/`, which is licensed under the BSD-3-Clause license. See [opus-1.6.1/COPYING](opus-1.6.1/COPYING) for full copyright and patent grant notices.

---

## Credits

- **Opus Codec** - [opus-codec.org](https://opus-codec.org/)
- **Expo Modules** - [docs.expo.dev](https://docs.expo.dev/modules/)

---

## Support

- 📧 **Email:** `opuslib@outlook.com`
- 🐛 **Issues:** [GitHub Issues](https://github.com/scdales/opuslib/issues)
- 💬 **Discussions:** [GitHub Discussions](https://github.com/scdales/opuslib/discussions)

---

## Acknowledgments

Special thanks to the Opus development team for creating an exceptional codec, and the Expo team for their awesome module framework.
