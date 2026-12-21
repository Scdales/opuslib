# Example Transcription Relay

Keep speech-to-text API keys on a small server instead of bundling them inside the mobile app. This relay accepts one raw Opus packet per binary WebSocket frame from `example/App.tsx` and forwards them to a streaming receiver.

## Quick Start

```bash
cd example/relay
npm install
```

### 1. Local Inspect Mode (no API key required)

Validates every raw Opus packet's RFC 6716 TOC header over WebSocket and reports packet counts back to the app:

```bash
npm start
```

### 2. xAI Streaming Speech-to-Text

Forwards each binary WebSocket frame 1:1 to `wss://api.x.ai/v1/stt?encoding=opus`:

```bash
PROVIDER=xai XAI_API_KEY=your_key npm start
```

### 3. Deepgram Flux (`/v2/listen`)

Forwards raw Opus frames to `wss://api.deepgram.com/v2/listen?model=flux-general-en&encoding=opus&sample_rate=16000`:

```bash
PROVIDER=deepgram DEEPGRAM_API_KEY=your_key npm start
```

## Connect From the Example App

Enter `ws://<your-lan-ip>:8787` in the **Optional Transcription Relay** input in `example/App.tsx` and tap **Start Recording**.
