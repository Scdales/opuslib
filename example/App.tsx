import { useCallback, useEffect, useRef, useState } from 'react';
import {
  OPUS_STREAM_PRESETS,
  inspectOpusPacket,
  useOpusStream,
  type OpusPacket,
  type OpusPacketInfo,
} from 'opuslib';
import {
  Button,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

const SPEECH_CONFIG = OPUS_STREAM_PRESETS.speech;
const SAMPLES_PER_FRAME = Math.round(
  (SPEECH_CONFIG.sampleRate * SPEECH_CONFIG.frameSize) / 1000,
);
const MAX_QUEUED_PACKETS = 50;
const RELAY_END_GRACE_MS = 1200;
const STATS_FLUSH_MS = 100;

type RelayStatus = 'disabled' | 'connecting' | 'connected' | 'disconnected' | 'error';

interface RelayMessage {
  type?: string;
  text?: string;
  message?: string;
}

interface CaptureStats {
  packetCount: number;
  opusBytes: number;
  totalDurationMs: number;
  audioLevel: number;
  validPackets: number;
  invalidPackets: number;
  orderIssues: number;
  droppedPackets: number;
  lastPacketInfo: OpusPacketInfo | null;
}

const INITIAL_STATS: CaptureStats = {
  packetCount: 0,
  opusBytes: 0,
  totalDurationMs: 0,
  audioLevel: 0,
  validPackets: 0,
  invalidPackets: 0,
  orderIssues: 0,
  droppedPackets: 0,
  lastPacketInfo: null,
};

export default function App() {
  const [stats, setStats] = useState<CaptureStats>(INITIAL_STATS);
  const [relayUrl, setRelayUrl] = useState('');
  const [relayStatus, setRelayStatus] = useState<RelayStatus>('disabled');
  const [relayMessage, setRelayMessage] = useState<string | null>(null);
  const [partialTranscript, setPartialTranscript] = useState('');
  const [finalTranscript, setFinalTranscript] = useState('');
  const [firstResultMs, setFirstResultMs] = useState<number | null>(null);

  const statsRef = useRef<CaptureStats>({ ...INITIAL_STATS });
  const expectedIndexRef = useRef(0);
  const streamStartAtRef = useRef<number | null>(null);
  const firstResultRecordedRef = useRef(false);

  const socketRef = useRef<WebSocket | null>(null);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sendQueueRef = useRef<Uint8Array[]>([]);
  const relayUrlRef = useRef(relayUrl);
  relayUrlRef.current = relayUrl;

  const flushStats = useCallback(() => {
    setStats({ ...statsRef.current });
  }, []);

  const clearCloseTimer = useCallback(() => {
    if (closeTimerRef.current !== null) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  const dropQueuedPackets = useCallback(() => {
    if (sendQueueRef.current.length > 0) {
      statsRef.current.droppedPackets += sendQueueRef.current.length;
      sendQueueRef.current = [];
    }
  }, []);

  const forceCloseRelay = useCallback(
    (nextStatus: RelayStatus) => {
      clearCloseTimer();
      const ws = socketRef.current;
      socketRef.current = null;
      dropQueuedPackets();
      if (ws) {
        try {
          ws.close();
        } catch {
        }
      }
      setRelayStatus(nextStatus);
      flushStats();
    },
    [clearCloseTimer, dropQueuedPackets, flushStats],
  );

  const closeRelay = useCallback(
    (sendEndSignal: boolean) => {
      clearCloseTimer();
      const ws = socketRef.current;
      if (!ws) {
        sendQueueRef.current = [];
        return;
      }

      if (sendEndSignal && ws.readyState === WebSocket.OPEN) {
        try {
          ws.send(JSON.stringify({ type: 'end' }));
          closeTimerRef.current = setTimeout(() => {
            if (socketRef.current === ws) {
              forceCloseRelay('disconnected');
            }
          }, RELAY_END_GRACE_MS);
          return;
        } catch {
        }
      }

      forceCloseRelay(relayUrlRef.current.trim() ? 'disconnected' : 'disabled');
    },
    [clearCloseTimer, forceCloseRelay],
  );

  const connectRelay = useCallback(
    (url: string) => {
      forceCloseRelay('disabled');
      const trimmed = url.trim();
      if (!trimmed) {
        setRelayMessage(null);
        return;
      }

      setRelayStatus('connecting');
      setRelayMessage(null);

      try {
        const ws = new WebSocket(trimmed);
        socketRef.current = ws;

        ws.onopen = () => {
          if (socketRef.current !== ws) return;
          setRelayStatus('connected');
          const queued = sendQueueRef.current;
          sendQueueRef.current = [];
          for (let i = 0; i < queued.length; i++) {
            if (ws.readyState !== WebSocket.OPEN) {
              statsRef.current.droppedPackets += queued.length - i;
              flushStats();
              break;
            }
            try {
              ws.send(queued[i]);
            } catch {
              statsRef.current.droppedPackets += queued.length - i;
              flushStats();
              break;
            }
          }
        };

        ws.onmessage = (event) => {
          if (socketRef.current !== ws || typeof event.data !== 'string') return;
          try {
            const msg = JSON.parse(event.data) as RelayMessage;
            if (msg.type === 'partial' && typeof msg.text === 'string') {
              if (
                !firstResultRecordedRef.current &&
                streamStartAtRef.current !== null &&
                msg.text.length > 0
              ) {
                firstResultRecordedRef.current = true;
                setFirstResultMs(Date.now() - streamStartAtRef.current);
              }
              setPartialTranscript(msg.text);
            } else if (msg.type === 'final' && typeof msg.text === 'string') {
              if (
                !firstResultRecordedRef.current &&
                streamStartAtRef.current !== null &&
                msg.text.length > 0
              ) {
                firstResultRecordedRef.current = true;
                setFirstResultMs(Date.now() - streamStartAtRef.current);
              }
              setPartialTranscript('');
              setFinalTranscript((prev) => (prev ? `${prev} ${msg.text}` : msg.text!));
            } else if (msg.type === 'error' && typeof msg.message === 'string') {
              setRelayStatus('error');
              setRelayMessage(msg.message);
            } else if (msg.type === 'status' && typeof msg.message === 'string') {
              setRelayMessage(msg.message);
            }
          } catch {
          }
        };

        ws.onerror = () => {
          if (socketRef.current !== ws) return;
          setRelayStatus('error');
          setRelayMessage('Relay connection failed. Local capture is still running.');
        };

        ws.onclose = () => {
          if (socketRef.current !== ws) return;
          clearCloseTimer();
          socketRef.current = null;
          dropQueuedPackets();
          flushStats();
          setRelayStatus((prev) => (prev === 'error' ? 'error' : 'disconnected'));
        };
      } catch (err) {
        setRelayStatus('error');
        setRelayMessage(err instanceof Error ? err.message : String(err));
      }
    },
    [clearCloseTimer, dropQueuedPackets, flushStats, forceCloseRelay],
  );

  const forwardPacketToRelay = useCallback((packet: OpusPacket) => {
    const ws = socketRef.current;
    if (!ws) {
      if (relayUrlRef.current.trim().length > 0) {
        statsRef.current.droppedPackets += 1;
      }
      return;
    }

    if (ws.readyState === WebSocket.OPEN) {
      try {
        ws.send(packet.data);
      } catch {
        statsRef.current.droppedPackets += 1;
      }
      return;
    }

    if (ws.readyState === WebSocket.CONNECTING) {
      if (sendQueueRef.current.length >= MAX_QUEUED_PACKETS) {
        sendQueueRef.current.shift();
        statsRef.current.droppedPackets += 1;
      }
      sendQueueRef.current.push(packet.data);
      return;
    }

    statsRef.current.droppedPackets += 1;
  }, []);

  const handlePacket = useCallback(
    (packet: OpusPacket) => {
      const current = statsRef.current;
      current.packetCount += 1;
      current.opusBytes += packet.data.byteLength;
      current.totalDurationMs += packet.duration;

      const info = inspectOpusPacket(packet.data);
      if (
        info !== null &&
        info.channels === SPEECH_CONFIG.channels &&
        info.durationMs === SPEECH_CONFIG.frameSize
      ) {
        current.validPackets += 1;
        current.lastPacketInfo = info;
      } else {
        current.invalidPackets += 1;
      }

      const expectedIndex = expectedIndexRef.current;
      expectedIndexRef.current += 1;
      if (
        packet.packetIndex !== expectedIndex ||
        packet.sampleOffset !== expectedIndex * SAMPLES_PER_FRAME
      ) {
        current.orderIssues += 1;
      }

      if (packet.audioLevel !== undefined) {
        current.audioLevel = packet.audioLevel;
      }

      forwardPacketToRelay(packet);
    },
    [forwardPacketToRelay],
  );

  const { stream, isStreaming, isPaused, isStarting, isStopping, session, error } =
    useOpusStream({
      preset: 'speech',
      enableAudioLevel: true,
      onPacket: handlePacket,
      onStarted: () => {
        streamStartAtRef.current = Date.now();
      },
      onEnd: () => {
        flushStats();
        closeRelay(true);
      },
    });

  useEffect(() => {
    if (!isStreaming) return;
    const id = setInterval(flushStats, STATS_FLUSH_MS);
    return () => clearInterval(id);
  }, [flushStats, isStreaming]);

  useEffect(() => {
    return () => {
      clearCloseTimer();
      const ws = socketRef.current;
      socketRef.current = null;
      sendQueueRef.current = [];
      if (ws) {
        try {
          ws.close();
        } catch {
        }
      }
    };
  }, [clearCloseTimer]);

  const handleStart = async () => {
    statsRef.current = { ...INITIAL_STATS };
    expectedIndexRef.current = 0;
    firstResultRecordedRef.current = false;
    streamStartAtRef.current = null;

    setStats(INITIAL_STATS);
    setPartialTranscript('');
    setFinalTranscript('');
    setFirstResultMs(null);

    connectRelay(relayUrl);
    try {
      await stream.start();
    } catch {
      forceCloseRelay(relayUrl.trim() ? 'disconnected' : 'disabled');
    }
  };

  const handleStop = async () => {
    try {
      await stream.stop();
    } finally {
      flushStats();
      closeRelay(true);
    }
  };

  const equivalentPcmBytes = Math.round(
    (stats.totalDurationMs / 1000) * SPEECH_CONFIG.sampleRate * 2,
  );
  const savingsPct =
    equivalentPcmBytes > 0
      ? ((1 - stats.opusBytes / equivalentPcmBytes) * 100).toFixed(1)
      : '0.0';
  const effectiveKbps =
    stats.totalDurationMs > 0
      ? ((stats.opusBytes * 8) / stats.totalDurationMs).toFixed(1)
      : '0.0';
  const checkPassed =
    stats.packetCount > 0 &&
    stats.invalidPackets === 0 &&
    stats.orderIssues === 0;
  const isBusy = isStarting || isStopping;

  return (
    <SafeAreaView style={styles.container}>
      <ScrollView style={styles.scrollView}>
        <Text style={styles.header}>opuslib</Text>
        <Text style={styles.subtitle}>
          Real-time Opus 1.6.1 Streaming Example
        </Text>

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Controls</Text>
          <View style={styles.buttonRow}>
            <View style={styles.buttonFlex}>
              <Button
                title={isStreaming ? 'Stop' : 'Start Recording'}
                onPress={isStreaming ? handleStop : handleStart}
                disabled={isBusy}
                color={isStreaming ? '#ff3b30' : '#007aff'}
              />
            </View>
            {isStreaming && (
              <View style={styles.buttonFlex}>
                <Button
                  title={isPaused ? 'Resume' : 'Pause'}
                  onPress={isPaused ? stream.resume : stream.pause}
                  disabled={isBusy}
                  color="#5856d6"
                />
              </View>
            )}
          </View>
          <View style={styles.meterTrack}>
            <View
              style={[
                styles.meterFill,
                {
                  width: `${Math.round(Math.min(1, Math.max(0, stats.audioLevel)) * 100)}%`,
                },
              ]}
            />
          </View>
        </View>

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Bandwidth Savings (Live)</Text>
          <InfoRow
            label="Opus Sent"
            value={`${stats.opusBytes.toLocaleString()} bytes`}
          />
          <InfoRow
            label="Equivalent PCM16"
            value={`${equivalentPcmBytes.toLocaleString()} bytes`}
          />
          <InfoRow label="Reduction" value={`${savingsPct}% smaller`} />
          <InfoRow label="Effective Bitrate" value={`${effectiveKbps} kbps`} />
          <InfoRow
            label="Captured Duration"
            value={`${(stats.totalDurationMs / 1000).toFixed(2)} s`}
          />
        </View>

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Local Packet Check</Text>
          <InfoRow
            label="Status"
            value={
              stats.packetCount === 0
                ? 'Idle'
                : checkPassed
                  ? 'PASS (valid RFC 6716 packets)'
                  : 'FAIL'
            }
          />
          <InfoRow
            label="Valid / Total Packets"
            value={`${stats.validPackets} / ${stats.packetCount}`}
          />
          <InfoRow
            label="Sequence / Offset Issues"
            value={String(stats.orderIssues)}
          />
          {stats.lastPacketInfo && (
            <InfoRow
              label="Last Packet TOC"
              value={`${stats.lastPacketInfo.mode} / ${stats.lastPacketInfo.bandwidth} / ${stats.lastPacketInfo.durationMs}ms`}
            />
          )}
          {session && (
            <InfoRow
              label="Encoder Pre-Skip"
              value={`${session.preSkip} samples`}
            />
          )}
        </View>

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Optional Transcription Relay</Text>
          <TextInput
            style={styles.input}
            value={relayUrl}
            onChangeText={setRelayUrl}
            placeholder="ws://192.168.1.10:8787 (optional)"
            autoCapitalize="none"
            autoCorrect={false}
            editable={!isStreaming && !isBusy}
          />
          <InfoRow label="Relay Status" value={relayStatus} />
          {stats.droppedPackets > 0 && (
            <InfoRow
              label="Dropped Packets"
              value={String(stats.droppedPackets)}
            />
          )}
          {firstResultMs !== null && (
            <InfoRow
              label="Time to First Result"
              value={`${firstResultMs} ms`}
            />
          )}
          {relayMessage && <Text style={styles.hintText}>{relayMessage}</Text>}
          {(finalTranscript.length > 0 || partialTranscript.length > 0) && (
            <View style={styles.transcriptBox}>
              {finalTranscript.length > 0 && (
                <Text style={styles.finalText}>{finalTranscript}</Text>
              )}
              {partialTranscript.length > 0 && (
                <Text style={styles.partialText}>{partialTranscript}</Text>
              )}
            </View>
          )}
        </View>

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Preset (speech)</Text>
          <InfoRow
            label="Sample Rate"
            value={`${SPEECH_CONFIG.sampleRate / 1000} kHz`}
          />
          <InfoRow
            label="Target Bitrate"
            value={`${SPEECH_CONFIG.bitrate / 1000} kbps`}
          />
          <InfoRow label="Channels" value="Mono (1)" />
          <InfoRow label="Frame Size" value={`${SPEECH_CONFIG.frameSize} ms`} />
          <InfoRow
            label="Internal Batching"
            value={`${SPEECH_CONFIG.framesPerCallback} frames / callback`}
          />
        </View>

        {error && (
          <View style={[styles.section, styles.errorSection]}>
            <Text style={styles.sectionTitle}>Error</Text>
            <Text style={styles.errorText}>
              {error.code}: {error.message}
            </Text>
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

function InfoRow({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.infoRow}>
      <Text style={styles.infoLabel}>{label}:</Text>
      <Text style={styles.infoValue}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#f5f5f5',
  },
  scrollView: {
    flex: 1,
  },
  header: {
    fontSize: 28,
    fontWeight: 'bold',
    textAlign: 'center',
    marginTop: 20,
    marginBottom: 4,
  },
  subtitle: {
    fontSize: 15,
    textAlign: 'center',
    color: '#666',
    marginBottom: 16,
  },
  section: {
    marginHorizontal: 15,
    marginBottom: 14,
    backgroundColor: '#fff',
    borderRadius: 10,
    padding: 15,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.08,
    shadowRadius: 2,
    elevation: 2,
  },
  errorSection: {
    backgroundColor: '#fff5f5',
    borderColor: '#ff3b30',
    borderWidth: 1,
  },
  sectionTitle: {
    fontSize: 17,
    fontWeight: '600',
    marginBottom: 10,
  },
  buttonRow: {
    flexDirection: 'row',
    gap: 10,
  },
  buttonFlex: {
    flex: 1,
  },
  meterTrack: {
    height: 8,
    backgroundColor: '#e9e9ef',
    borderRadius: 4,
    overflow: 'hidden',
    marginTop: 12,
  },
  meterFill: {
    height: '100%',
    backgroundColor: '#34c759',
  },
  infoRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 7,
    borderBottomWidth: 1,
    borderBottomColor: '#f0f0f0',
  },
  infoLabel: {
    fontSize: 14,
    color: '#666',
  },
  infoValue: {
    fontSize: 14,
    fontWeight: '500',
  },
  input: {
    borderWidth: 1,
    borderColor: '#d0d0d8',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 14,
    marginBottom: 8,
  },
  hintText: {
    marginTop: 8,
    fontSize: 13,
    color: '#555',
  },
  transcriptBox: {
    marginTop: 10,
    padding: 10,
    backgroundColor: '#f8f9fb',
    borderRadius: 8,
  },
  finalText: {
    fontSize: 15,
    color: '#111',
  },
  partialText: {
    fontSize: 15,
    color: '#666',
    fontStyle: 'italic',
    marginTop: 4,
  },
  errorText: {
    color: '#ff3b30',
    fontSize: 14,
  },
});
