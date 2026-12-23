# opuslib

**Stream microphone audio as raw Opus 1.6.1 packets in Expo and React Native on iOS and Android.**

[![CI](https://github.com/Scdales/opuslib/actions/workflows/ci.yml/badge.svg)](https://github.com/Scdales/opuslib/actions/workflows/ci.yml)
[![npm version](https://img.shields.io/npm/v/opuslib.svg)](https://www.npmjs.com/package/opuslib)
[![npm downloads](https://img.shields.io/npm/dm/opuslib.svg)](https://www.npmjs.com/package/opuslib)
[![License: MIT](https://img.shields.io/npm/l/opuslib.svg)](https://opensource.org/licenses/MIT)

> **Requires an Expo Development Build (or bare React Native).** Because `opuslib` compiles vendored C/Swift/Kotlin code from Opus 1.6.1 source, it does not run in Expo Go.

![opuslib live speech streaming preview](https://raw.githubusercontent.com/Scdales/opuslib/main/docs/assets/demo.gif)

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
| Web | Not supported | JS stub throws an explicit `UNSUPPORTED_PLATFORM` error |

### Compatible Voice AI & Speech-to-Text Receivers

`opuslib` emits one complete, independently decodable raw RFC 6716 Opus packet per `onPacket` callback.

| Receiver | Expected Format | Status with `opuslib` |
| --- | --- | --- |
| [xAI Streaming STT](https://docs.grok.com/developers/model-capabilities/audio/speech-to-text#opus-streaming) | Raw Opus packets over binary WebSocket (`encoding=opus`) | Ready out of the box (included in [example/relay](example/relay/README.md)) |
| [Deepgram Flux](https://developers.deepgram.com/docs/flux/quickstart) | Raw Opus packets on `/v2/listen` (`encoding=opus&sample_rate=16000`) | Ready out of the box (included in [example/relay](example/relay/README.md)) |
| [Amazon Transcribe Streaming](https://docs.aws.amazon.com/transcribe/latest/APIReference/API_streaming_StartStreamTranscription.html) | `ogg-opus` container stream | Requires Ogg Opus framing (planned) |
| [Google Speech-to-Text V2](https://docs.cloud.google.com/speech-to-text/docs/reference/rest/v2/projects.locations.recognizers) | `OGG_OPUS` or `WEBM_OPUS` | Requires Ogg Opus framing (planned) |

---

## Features

- **Opus 1.6.1** - Latest codec version compiled from the [official source](https://opus-codec.org/downloads/)
- **`useOpusStream` hook** - Speech preset (16 kHz mono, 24 kbps, 20 ms), automatic permission handling, per-packet callbacks, and flush-aware `stop()`
- **Standalone PCM encoder (`createOpusEncoder`)** - Stateful native Opus encoding for existing PCM16 audio pipelines (`expo-audio`, custom recorders, VAD) without opening a microphone session or requiring mic permission
- **Thread-safe native encoding** - Capture and Opus encoding run on separate threads, keeping the real-time audio thread unblocked
- **High compression, low latency** - 24 kbps speech is ~91% smaller than 16 kHz mono PCM16 with 20 ms frames
- **Audio level metering** - Optional per-frame level (0.0-1.0) via `enableAudioLevel` and periodic RMS/peak `amplitude` events
- **Lifecycle events & flush-on-stop** - `audioStarted` (including encoder `preSkip`) and `audioEnd` with session counts so trailing audio is not lost
- **Zero JS dependencies** - Self-contained with vendored Opus source and an Expo config plugin

---

## Installation

### Expo Projects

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

#### EAS Build (iOS `cmake` setup)

iOS builds compile the vendored Opus 1.6.1 source into `Opus.xcframework` using `cmake` (locally via `brew install cmake`, and cached automatically across repeat `pod install` runs). Because EAS Build macOS images do not always preinstall `cmake`, add an `eas-build-pre-install` hook to your app:

1. In your app's `package.json`:

   ```json
   {
     "scripts": {
       "eas-build-pre-install": "./eas-build-pre-install.sh"
     }
   }
   ```

2. Create `eas-build-pre-install.sh` at your project root and run `chmod +x eas-build-pre-install.sh`:

   ```bash
   #!/usr/bin/env bash
   set -euo pipefail

   if [ "${EAS_BUILD_PLATFORM:-}" = "ios" ] && ! command -v cmake >/dev/null 2>&1; then
     HOMEBREW_NO_AUTO_UPDATE=1 brew install cmake
   fi
   ```

Set `OPUSLIB_FORCE_REBUILD=1` before `pod install` if you ever want to bypass the local `Opus.xcframework` cache.

### Bare React Native

```bash
npm install opuslib
# iOS (requires cmake via `brew install cmake`)
cd ios && pod install && cd ..
# Android: no additional steps needed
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

### Standalone PCM Encoder: `createOpusEncoder`

If your app already owns audio capture (for example with `expo-audio`, a custom recorder, or a VAD/DSP pipeline), use `createOpusEncoder` to encode PCM16 buffers directly without opening a second microphone session or requesting microphone permission:

```ts
import { createOpusEncoder } from 'opuslib';

const encoder = createOpusEncoder({
  sampleRate: 16000,
  channels: 1,
  bitrate: 24000,
});

try {
  for (const buffer of pcm16Buffers) {
    for (const packet of encoder.encode(buffer)) {
      socket.send(packet.data);
    }
  }

  // Silence-pads and flushes any trailing partial frame, then releases native resources
  for (const packet of encoder.finish()) {
    socket.send(packet.data);
  }
} finally {
  // Safe no-op if finish() already succeeded; releases native memory if an error occurred
  encoder.cancel();
}
```

**Required sample format:** signed 16-bit integer PCM, little-endian (`PCM16` / `s16le`), mono (`1` channel), at the configured `sampleRate` (`8000`, `12000`, `16000`, `24000`, or `48000` Hz). `encode()` accepts `Int16Array`, `Uint8Array` (even byte length), or `ArrayBuffer` (even byte length). Uneven buffer sizes are buffered internally across calls so every emitted `OpusPacket` contains one complete frame.

<details>
<summary><strong>Example: Piping <code>expo-audio</code> (<code>useAudioStream</code>) into <code>createOpusEncoder</code></strong></summary>

```tsx
import { useEffect, useRef } from 'react';
import { requestRecordingPermissionsAsync, useAudioStream } from 'expo-audio';
import { createOpusEncoder, type OpusEncoder } from 'opuslib';

export function useExpoAudioOpus(socket: WebSocket) {
  const encoderRef = useRef<OpusEncoder | null>(null);

  const { stream, isStreaming } = useAudioStream({
    sampleRate: 16000,
    channels: 1,
    encoding: 'int16', // 2 bytes/sample little-endian signed PCM16
    onBuffer: (buffer) => {
      if (!encoderRef.current) {
        // Use buffer.sampleRate in case the hardware delivers a different Opus-supported rate
        encoderRef.current = createOpusEncoder({
          sampleRate: buffer.sampleRate,
          channels: 1,
          bitrate: 24000,
        });
      }
      for (const packet of encoderRef.current.encode(buffer.data)) {
        socket.send(packet.data);
      }
    },
  });

  useEffect(() => {
    return () => {
      encoderRef.current?.cancel();
      encoderRef.current = null;
    };
  }, []);

  const start = async () => {
    const { granted } = await requestRecordingPermissionsAsync();
    if (!granted) return;
    await stream.start();
  };

  const stop = () => {
    stream.stop();
    const encoder = encoderRef.current;
    encoderRef.current = null;
    if (encoder) {
      try {
        for (const packet of encoder.finish()) {
          socket.send(packet.data);
        }
      } finally {
        encoder.cancel();
      }
    }
  };

  return { start, stop, isStreaming };
}
```

</details>

<details>
<summary><strong>Low-Level Event API (outside React)</strong></summary>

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

</details>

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

### Standalone Encoder: `createOpusEncoder(config?)`

Creates an independent, stateful native Opus encoder session. Does not require microphone permission and can run concurrently with other encoders or `useOpusStream`.

```typescript
interface OpusEncoderConfig {
  sampleRate?: number;        // 8000, 12000, 16000 (default), 24000, or 48000
  channels?: number;          // 1 (mono, default; stereo is not yet supported)
  bitrate?: number;           // 500-512000 bps (default: 24000)
  frameSize?: number;         // 2.5, 5, 10, 20 (default), 40, or 60 ms
  enableAudioLevel?: boolean; // Compute 0.0-1.0 audioLevel on each OpusPacket (default: false)
}

type Pcm16Input = Int16Array | Uint8Array | ArrayBuffer;

interface OpusEncoder {
  readonly sampleRate: number;
  readonly channels: number;
  readonly bitrate: number;
  readonly frameSize: number;
  readonly samplesPerFrame: number;
  readonly preSkip: number;
  readonly closed: boolean;
  encode(pcm16: Pcm16Input): OpusPacket[];
  finish(): OpusPacket[];
  cancel(): void;
  close(): void;
}
```

- **`encode(pcm16)`**: Appends mono little-endian PCM16 samples, encodes all complete frames into `OpusPacket[]` (matching the exact shape emitted by `useOpusStream`), and retains any remaining samples for the next call. Empty buffers return `[]`. Odd byte lengths on `Uint8Array` / `ArrayBuffer` throw `RangeError`.
- **`finish()`**: If partial samples remain in the buffer, silence-pads the tail to `samplesPerFrame`, emits the final `OpusPacket`, and immediately releases native encoder resources. Returns `[]` if no partial samples remain.
- **`cancel()` / `close()`**: Discards any buffered samples without encoding and immediately releases native encoder resources. Idempotent and safe to call in a `finally` block after `finish()`.
- Calling `encode()` or `finish()` on a closed encoder throws `OpusStreamError` with `code: 'ENCODER_CLOSED'`.

### Helper: `inspectOpusPacket(packet: Uint8Array)`

Validates RFC 6716 framing and parses the Table-of-Contents (TOC) header of a raw Opus packet without needing a decoder:

```typescript
import { inspectOpusPacket } from 'opuslib';

const info = inspectOpusPacket(packet.data);
// { config, mode: 'silk' | 'hybrid' | 'celt', bandwidth, channels: 1 | 2, frameDurationMs, frameCount, durationMs, byteLength }
```

<details>
<summary><strong>Low-Level Methods &amp; Event Payloads</strong></summary>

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

#### `startStreaming(config: AudioConfig): Promise<void>`

Start audio capture and Opus encoding. Throws `RangeError` for invalid config, or a coded native error (`ALREADY_STREAMING`, `PERMISSION_DENIED`, `INVALID_AUDIO_CONFIG`, `AUDIO_CAPTURE_ERROR`, `OPUS_ENCODING_ERROR`).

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

#### `stopStreaming(): Promise<void>` / `pauseStreaming(): void` / `resumeStreaming(): void`

Stop capture and release resources, or pause/resume while keeping capture resources allocated.

#### Events

- **`audioChunk`** (`AudioChunkEvent`): `{ data: Uint8Array, frames: OpusFrame[], timestamp: number, sequenceNumber: number, duration: number, frameCount: number }`. Each `OpusFrame` is `{ data: Uint8Array, audioLevel?: number }` containing one independently decodable Opus packet. Frames are never concatenated. With the default `framesPerCallback` of `1`, `data === frames[0].data`.
- **`audioStarted`** (`AudioStartedEvent`): `{ timestamp, sampleRate, channels, bitrate, frameSize, preSkip }`. Emitted once when capture begins; `preSkip` is the encoder lookahead in samples.
- **`audioEnd`** (`AudioEndEvent`): `{ timestamp, totalDuration, totalPackets, totalFrames, totalCallbacks }`. Emitted once on stop after the final partial frame is silence-padded and flushed (`totalPackets` is a deprecated alias for `totalCallbacks`).
- **`amplitude`** (`AmplitudeEvent`): `{ rms, peak, timestamp }` (requires `enableAmplitudeEvents: true`; auto-enabled by `useOpusStream` when `onAmplitude` is provided).
- **`error`** (`ErrorEvent`): `{ code, message }`.

</details>

---

## Platform Notes & Capabilities

| Capability | iOS | Android | Web |
| --- | --- | --- | --- |
| Live mono microphone capture (`channels: 1`) | Supported | Supported | Not supported |
| Standalone PCM16 encoder (`createOpusEncoder`) | Supported | Supported | Not supported |
| Sample rates (`8`, `12`, `16`, `24`, `48` kHz) | Supported | Supported | Not supported |
| Frame sizes (`2.5`, `5`, `10`, `20`, `40`, `60` ms) | Supported | Supported | Not supported |
| Frame batching (`framesPerCallback`) | Supported | Supported | Not supported |
| Per-frame `audioLevel` & `amplitude` events | Supported | Supported | Not supported |
| Stereo capture (`channels: 2`) | Rejected | Rejected | Not supported |
| DRED packet recovery (`dredDuration`) | Disabled (`-DOPUS_DRED=OFF`) | Disabled (`-DOPUS_DRED=OFF`) | Not supported |

### iOS `AVAudioSession` Configuration

Defaults to `record` category with `measurement` mode (pure recording, system audio processing disabled). Override it per session with `iosAudioSession` for simultaneous playback, echo cancellation, or Bluetooth/speaker routing:

```typescript
await Opuslib.startStreaming({
  sampleRate: 24000, channels: 1, bitrate: 24000, frameSize: 20, framesPerCallback: 5,
  iosAudioSession: {
    category: 'playAndRecord',
    mode: 'default',
    options: ['defaultToSpeaker', 'allowBluetooth'],
  },
});
```

- **Categories:** `record` (default), `playAndRecord`, `playback`, `ambient`
- **Modes:** `measurement` (default), `default`, `voiceChat`, `spokenAudio`
- **Options:** `mixWithOthers`, `defaultToSpeaker`, `allowBluetooth`, `allowAirPlay`, `allowBluetoothA2DP`

<details>
<summary><strong>Troubleshooting &amp; Technical Details</strong></summary>

### Troubleshooting

- **iOS "Microphone permission not granted":** Configure the `opuslib` config plugin in `app.json` (or add `NSMicrophoneUsageDescription` to `Info.plist`) and run `npx expo prebuild`.
- **Android "Microphone permission not granted":** Call `Opuslib.requestPermissionsAsync()` (or use `useOpusStream`, which requests permission automatically).
- **iOS build errors:** Clean pods and force-rebuild `Opus.xcframework`:
  ```bash
  cd ios && rm -rf Pods Podfile.lock && OPUSLIB_FORCE_REBUILD=1 pod install && cd ..
  ```
- **Android build errors:** Clean Gradle and CMake caches:
  ```bash
  cd android && ./gradlew clean && rm -rf .cxx build && cd ..
  ```

### Architecture

Capture and encoding run on **separate threads**. The capture thread only reads PCM, converts it, and copies the samples onto a dedicated serial encoding thread; all Opus encoder state and `opus_encode()` calls happen there so the real-time audio thread is never blocked.

```
Capture thread                      Encoding thread (serial)
  |  read PCM (AVAudioEngine / AudioRecord)
  |  convert + copy ----- post ----> append to pending buffer
  |                                  while (>= one frame) opus_encode() -> frame
  |                                  per-frame audioLevel (if enabled)
  |                                  batch framesPerCallback -> emit audioChunk
  |  (stop) ------------- flush ---> pad silence + encode tail -> emit audioEnd
```

- **iOS:** `AVAudioEngine` capture (48 kHz PCM), `AVAudioConverter` resampling, serial `DispatchQueue`, statically linked `Opus.xcframework` (`iphoneos` `arm64` + `iphonesimulator` `arm64`/`x86_64`), Obj-C CTL bridge.
- **Android:** `AudioRecord` capture, dedicated `HandlerThread`, JNI wrapper (`arm64-v8a`, `armeabi-v7a`, `x86_64`) with 16 KB ELF LOAD alignment.
- **CMake flags:** `-DCMAKE_BUILD_TYPE=Release -DOPUS_DRED=OFF -DOPUS_BUILD_SHARED_LIBRARY=OFF -DOPUS_BUILD_TESTING=OFF -DOPUS_BUILD_PROGRAMS=OFF`.

</details>

---

## Contributing

Contributions are welcome! Read [CONTRIBUTING.md](CONTRIBUTING.md) before submitting PRs.

```bash
git clone https://github.com/Scdales/opuslib.git
cd opuslib
npm install
npm run build
npm test
```

## License

MIT License. See [LICENSE](LICENSE) for details.

This package vendors the official [Opus 1.6.1](https://opus-codec.org/) C source tree under `opus-1.6.1/`, licensed under the BSD-3-Clause license. See [opus-1.6.1/COPYING](opus-1.6.1/COPYING) for full copyright and patent grant notices.

## Support

- **Issues:** [GitHub Issues](https://github.com/Scdales/opuslib/issues)
- **Discussions:** [GitHub Discussions](https://github.com/Scdales/opuslib/discussions)
- **Email:** `opuslib@outlook.com`
