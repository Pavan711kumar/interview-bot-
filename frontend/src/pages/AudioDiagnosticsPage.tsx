import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  AudioWaveform,
  CheckCircle2,
  CircleDot,
  Info,
  MicOff,
  Radio,
  Square,
  Trash2,
} from 'lucide-react';
import {
  detectBrowserSupport,
  IncomingAudioCaptureEngine,
} from '../audio/captureEngine';
import { AudioLevelMeter } from '../components/AudioLevelMeter';
import { WaveformCanvas } from '../components/WaveformCanvas';
import type { AudioTrackDiagnostics } from '../types';
import { formatDuration } from '../utils/format';

export function AudioDiagnosticsPage() {
  const engineRef = useRef<IncomingAudioCaptureEngine | null>(null);
  if (!engineRef.current) {
    engineRef.current = new IncomingAudioCaptureEngine();
  }

  const support = detectBrowserSupport();
  const [connected, setConnected] = useState(false);
  const [trackInfo, setTrackInfo] = useState<AudioTrackDiagnostics | null>(null);
  const [rms, setRms] = useState(0);
  const [peak, setPeak] = useState(0);
  const [isSilent, setIsSilent] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string>('Ready. Click Connect Audio to test incoming meeting sound.');

  // Consent & local recording state
  const [consentChecked, setConsentChecked] = useState(false);
  const [recording, setRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [recordingUrl, setRecordingUrl] = useState<string | null>(null);
  const [recordingMeta, setRecordingMeta] = useState<{ sizeKb: number; type: string } | null>(null);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearInterval(timerRef.current);
      void engineRef.current?.disconnect();
    };
  }, []);

  useEffect(() => {
    return () => {
      if (recordingUrl) URL.revokeObjectURL(recordingUrl);
    };
  }, [recordingUrl]);

  const handleConnect = async () => {
    setError(null);
    if (!consentChecked) {
      setError('Confirm participant consent before capturing external meeting audio.');
      return;
    }
    try {
      const diag = await engineRef.current!.connect({
        onLevel: (r, p, silent) => {
          setRms(r);
          setPeak(p);
          setIsSilent(silent);
        },
        onTrackEnded: (reason) => {
          setConnected(false);
          setRecording(false);
          setTrackInfo(null);
          setRms(0);
          setPeak(0);
          if (timerRef.current !== null) {
            window.clearInterval(timerRef.current);
            timerRef.current = null;
          }
          setStatusMsg(reason);
        },
        onError: (msg) => setError(msg),
      });
      setTrackInfo(diag);
      setConnected(true);
      setStatusMsg('Incoming audio connected. Play meeting/tab audio to inspect signal levels.');
    } catch (err) {
      setConnected(false);
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleDisconnect = async () => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    setRecording(false);
    await engineRef.current?.disconnect();
    setConnected(false);
    setTrackInfo(null);
    setRms(0);
    setPeak(0);
    setIsSilent(true);
    setStatusMsg('Audio sharing stopped and all media tracks released.');
  };

  const handleStartRecording = () => {
    setError(null);
    if (!consentChecked) {
      setError('Confirm consent before recording diagnostic audio.');
      return;
    }
    try {
      if (recordingUrl) {
        URL.revokeObjectURL(recordingUrl);
        setRecordingUrl(null);
        setRecordingMeta(null);
      }
      engineRef.current!.startLocalTestRecording((blob, url, mimeType) => {
        setRecordingUrl(url);
        setRecordingMeta({ sizeKb: Math.max(1, Math.round(blob.size / 1024)), type: mimeType });
        setStatusMsg('Test recording complete (stored locally in browser memory only).');
      });
      setRecording(true);
      setRecordSeconds(0);
      timerRef.current = window.setInterval(() => setRecordSeconds((s) => s + 1), 1000);
      setStatusMsg('Recording temporary diagnostic clip locally...');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleStopRecording = () => {
    engineRef.current?.stopLocalTestRecording();
    setRecording(false);
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
  };

  const handleClearRecording = () => {
    if (recordingUrl) URL.revokeObjectURL(recordingUrl);
    setRecordingUrl(null);
    setRecordingMeta(null);
    setRecordSeconds(0);
    setStatusMsg('Temporary local recording cleared from memory.');
  };

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight flex items-center gap-2.5">
            <AudioWaveform className="h-6 w-6 text-indigo-500" />
            Audio Diagnostics
          </h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Verify incoming meeting audio clarity, Bluetooth headphone routing, and student voice exclusion before live STT.
          </p>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/25 bg-emerald-500/10 px-3 py-1 text-xs font-medium text-emerald-700 dark:text-emerald-300">
          <MicOff className="h-3.5 w-3.5" />
          Microphone NOT requested
        </span>
      </div>

      {/* Browser Compatibility Notice */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
        <div className="flex items-start gap-3">
          <Info className="mt-0.5 h-5 w-5 shrink-0 text-sky-500" />
          <div className="space-y-1 text-xs text-slate-600 dark:text-slate-300">
            <div className="font-semibold text-slate-800 dark:text-slate-100">
              Detected Browser: {support.browserName} {support.supported ? '(getDisplayMedia available)' : '(Unsupported)'}
            </div>
            {support.notes.map((n, i) => (
              <p key={i}>{n}</p>
            ))}
            <p className="pt-1 text-slate-500 dark:text-slate-400">
              Tested baseline: Chrome tab audio, Google Meet Web incoming detection, Zoom Desktop system audio, and Redmi Buds 5 passed signal detection.
              Zoom Web and Microsoft Teams remain untested in the baseline POC. System audio may contain echoes, notifications, or loopback sound.
            </p>
          </div>
        </div>
      </div>

      {/* Error Banner */}
      {error && (
        <div className="flex items-start gap-2.5 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-700 dark:text-rose-300">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Main Capture & Recording Panel */}
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="lg:col-span-2 space-y-5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          {/* Consent */}
          <label className="flex items-start gap-2.5 rounded-lg border border-slate-200 dark:border-slate-700/80 bg-slate-50 dark:bg-slate-950/60 p-3 text-xs cursor-pointer">
            <input
              type="checkbox"
              checked={consentChecked}
              onChange={(e) => setConsentChecked(e.target.checked)}
              className="mt-0.5 h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
            />
            <span className="text-slate-600 dark:text-slate-300 leading-relaxed">
              I confirm all relevant meeting participants consent to temporary audio capture for mock interview diagnostics.
              Recordings stay in local browser memory only and are never uploaded or saved automatically.
            </span>
          </label>

          {/* Status & Controls */}
          <div className="flex flex-wrap items-center gap-2.5">
            {!connected ? (
              <button
                onClick={handleConnect}
                className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white shadow-sm hover:bg-indigo-500 transition-colors"
              >
                <Radio className="h-4 w-4" />
                Connect Audio
              </button>
            ) : (
              <button
                onClick={handleDisconnect}
                className="inline-flex items-center gap-2 rounded-lg bg-rose-600 px-4 py-2 text-sm font-medium text-white shadow-sm hover:bg-rose-500 transition-colors"
              >
                <Square className="h-4 w-4" />
                Stop Audio Sharing
              </button>
            )}

            {connected && !recording && (
              <button
                onClick={handleStartRecording}
                className="inline-flex items-center gap-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-4 py-2 text-sm font-medium hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors"
              >
                <CircleDot className="h-4 w-4 text-rose-500" />
                Start Test Recording
              </button>
            )}

            {recording && (
              <button
                onClick={handleStopRecording}
                className="inline-flex items-center gap-2 rounded-lg border border-rose-500/40 bg-rose-500/15 px-4 py-2 text-sm font-medium text-rose-700 dark:text-rose-300"
              >
                <Square className="h-4 w-4" />
                Stop Recording ({formatDuration(recordSeconds)})
              </button>
            )}
          </div>

          <p className="text-xs text-slate-500 dark:text-slate-400">{statusMsg}</p>

          {/* Waveform & Level Meter */}
          <div className="space-y-4 pt-1">
            <WaveformCanvas analyser={engineRef.current?.getAnalyser() ?? null} active={connected} height={110} />
            <AudioLevelMeter rms={rms} peak={peak} isSilent={isSilent} connected={connected} />
          </div>

          {/* Local Playback */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-4">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Temporary Local Playback
              </span>
              {recordingUrl && (
                <button
                  onClick={handleClearRecording}
                  className="inline-flex items-center gap-1 text-xs font-medium text-rose-600 dark:text-rose-400 hover:underline"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Clear Recording
                </button>
              )}
            </div>
            {recordingUrl ? (
              <div className="space-y-2">
                <audio controls src={recordingUrl} className="w-full" />
                <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                  In-memory clip • {recordingMeta?.sizeKb} KB • {recordingMeta?.type}
                </p>
              </div>
            ) : (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                No test clip recorded yet. Connect audio and click <strong>Start Test Recording</strong> to capture a short clip for local playback verification.
              </p>
            )}
          </div>
        </div>

        {/* Track Info & Verification Checklist */}
        <div className="space-y-5">
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
            <h3 className="text-sm font-semibold mb-3">Audio Track Info</h3>
            {trackInfo ? (
              <dl className="space-y-2 text-xs">
                <div className="flex justify-between gap-2">
                  <dt className="text-slate-500">Label</dt>
                  <dd className="text-right font-medium truncate max-w-[160px]" title={trackInfo.label}>
                    {trackInfo.label}
                  </dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-slate-500">State</dt>
                  <dd className="font-mono text-emerald-500">{trackInfo.readyState}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-slate-500">Surface</dt>
                  <dd className="font-mono">{trackInfo.displaySurface || 'unknown'}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-slate-500">Sample Rate</dt>
                  <dd className="font-mono">{trackInfo.sampleRate ? `${trackInfo.sampleRate} Hz` : 'browser default'}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-slate-500">Channels</dt>
                  <dd className="font-mono">{trackInfo.channelCount ?? '—'}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-slate-500">Muted</dt>
                  <dd className="font-mono">{String(trackInfo.muted)}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-slate-500">Echo Cancel</dt>
                  <dd className="font-mono">{trackInfo.echoCancellation !== undefined ? String(trackInfo.echoCancellation) : '—'}</dd>
                </div>
              </dl>
            ) : (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Connect an audio source to inspect active track metadata.
              </p>
            )}
          </div>

          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
            <h3 className="text-sm font-semibold mb-3">What to Verify</h3>
            <ul className="space-y-2 text-xs text-slate-600 dark:text-slate-300">
              {[
                'Interviewer voice clarity & volume',
                'Student voice exclusion (talk while remote is muted)',
                'Bluetooth headphone routing (no drop/distortion)',
                'Unexpected system notifications or background noise',
                'Clean start/stop and browser "Stop sharing" recovery',
              ].map((item, idx) => (
                <li key={idx} className="flex items-start gap-2">
                  <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-indigo-500" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
}
