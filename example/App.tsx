import { useCallback, useEffect, useRef, useState } from 'react';
import Opuslib, { type Subscription } from 'opuslib';
import { Button, SafeAreaView, ScrollView, StyleSheet, Text, View } from 'react-native';

const STREAM_CONFIG = {
  sampleRate: 16000,
  channels: 1,
  bitrate: 24000,
  frameSize: 20,
  framesPerCallback: 5,
  enableAudioLevel: true,
} as const;

export default function App() {
  const [isRecording, setIsRecording] = useState(false);
  const [isBusy, setIsBusy] = useState(false);
  const [frameCount, setFrameCount] = useState(0);
  const [totalBytes, setTotalBytes] = useState(0);
  const [preSkip, setPreSkip] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const subscriptionsRef = useRef<Subscription[]>([]);
  const frameCountRef = useRef(0);
  const totalBytesRef = useRef(0);

  const removeSubscriptions = useCallback(() => {
    for (const sub of subscriptionsRef.current) {
      sub.remove();
    }
    subscriptionsRef.current = [];
  }, []);

  useEffect(() => {
    return () => {
      removeSubscriptions();
      Opuslib.stopStreaming().catch(() => {});
    };
  }, [removeSubscriptions]);

  const startRecording = async () => {
    if (isBusy || isRecording) return;
    setIsBusy(true);
    try {
      setError(null);
      setFrameCount(0);
      setTotalBytes(0);
      setPreSkip(null);
      frameCountRef.current = 0;
      totalBytesRef.current = 0;

      const permission = await Opuslib.requestPermissionsAsync();
      if (!permission.granted) {
        setError('Microphone permission denied');
        return;
      }

      removeSubscriptions();

      const startedSub = Opuslib.addAudioStartedListener((event) => {
        setPreSkip(event.preSkip);
      });

      const chunkSub = Opuslib.addListener('audioChunk', (event) => {
        let batchBytes = 0;
        for (const frame of event.frames) {
          batchBytes += frame.data.byteLength;
        }
        frameCountRef.current += event.frames.length;
        totalBytesRef.current += batchBytes;
        setFrameCount(frameCountRef.current);
        setTotalBytes(totalBytesRef.current);
      });

      const endSub = Opuslib.addAudioEndListener(() => {
        setIsRecording(false);
        removeSubscriptions();
      });

      const errorSub = Opuslib.addErrorListener((event) => {
        setError(`${event.code}: ${event.message}`);
        setIsRecording(false);
      });

      subscriptionsRef.current = [startedSub, chunkSub, endSub, errorSub];

      await Opuslib.startStreaming(STREAM_CONFIG);
      setIsRecording(true);
    } catch (err) {
      removeSubscriptions();
      setIsRecording(false);
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setIsBusy(false);
    }
  };

  const stopRecording = async () => {
    if (isBusy || !isRecording) return;
    setIsBusy(true);
    try {
      await Opuslib.stopStreaming();
      setIsRecording(false);
    } catch (err) {
      removeSubscriptions();
      setIsRecording(false);
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setIsBusy(false);
    }
  };

  return (
    <SafeAreaView style={styles.container}>
      <ScrollView style={styles.scrollView}>
        <Text style={styles.header}>opuslib</Text>
        <Text style={styles.subtitle}>Real-time Opus 1.6.1 Audio Encoding Example</Text>

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Configuration</Text>
          <InfoRow label="Sample Rate" value={`${STREAM_CONFIG.sampleRate / 1000} kHz`} />
          <InfoRow label="Bitrate" value={`${STREAM_CONFIG.bitrate / 1000} kbps`} />
          <InfoRow label="Channels" value="Mono" />
          <InfoRow label="Frame Size" value={`${STREAM_CONFIG.frameSize} ms`} />
          <InfoRow label="Frames / Callback" value={String(STREAM_CONFIG.framesPerCallback)} />
          {preSkip !== null && <InfoRow label="Encoder Pre-Skip" value={`${preSkip} samples`} />}
        </View>

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Controls</Text>
          <Button
            title={isRecording ? 'Stop Recording' : 'Start Recording'}
            onPress={isRecording ? stopRecording : startRecording}
            disabled={isBusy}
            color={isRecording ? '#ff3b30' : '#007aff'}
          />
        </View>

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Statistics</Text>
          <InfoRow label="Status" value={isRecording ? 'Recording' : 'Stopped'} />
          <InfoRow label="Opus Frames" value={frameCount.toString()} />
          <InfoRow label="Total Bytes" value={`${totalBytes.toLocaleString()} bytes`} />
          {frameCount > 0 && (
            <InfoRow
              label="Avg Frame Size"
              value={`${Math.round(totalBytes / frameCount)} bytes`}
            />
          )}
        </View>

        {error && (
          <View style={[styles.section, styles.errorSection]}>
            <Text style={styles.sectionTitle}>Error</Text>
            <Text style={styles.errorText}>{error}</Text>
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
    marginBottom: 5,
  },
  subtitle: {
    fontSize: 16,
    textAlign: 'center',
    color: '#666',
    marginBottom: 20,
  },
  section: {
    margin: 15,
    backgroundColor: '#fff',
    borderRadius: 10,
    padding: 15,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.1,
    shadowRadius: 2,
    elevation: 2,
  },
  errorSection: {
    backgroundColor: '#fff5f5',
    borderColor: '#ff3b30',
    borderWidth: 1,
  },
  sectionTitle: {
    fontSize: 18,
    fontWeight: '600',
    marginBottom: 10,
  },
  infoRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 8,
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
  errorText: {
    color: '#ff3b30',
    fontSize: 14,
  },
});
