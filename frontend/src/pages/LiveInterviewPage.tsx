import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  Edit3,
  FileText,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  Radio,
  RefreshCw,
  Send,
  Sparkles,
  Square,
} from 'lucide-react';
import { IncomingAudioCaptureEngine } from '../audio/captureEngine';
import { InterviewWsClient } from '../audio/wsClient';
import { AudioLevelMeter } from '../components/AudioLevelMeter';
import { EmptyState } from '../components/EmptyState';
import { RichAnswerText } from '../components/RichAnswerText';
import { StatusBadge } from '../components/StatusBadge';
import { WaveformCanvas } from '../components/WaveformCanvas';
import { api, buildWsUrl, clearAuthToken, getAuthToken } from '../services/api';
import type {
  AIStatus,
  AnswerFormat,
  InterviewSession,
  LiveStatus,
  QuestionAnswerItem,
  ResumeItem,
  TranscriptSegment,
} from '../types';
import { ANSWER_FORMAT_LABELS, formatDuration, formatTimestampMs } from '../utils/format';

interface LiveInterviewPageProps {
  session: InterviewSession | null;
  resume: ResumeItem | null;
  aiStatus: AIStatus | null;
  authRequired?: boolean;
  onUnauthorized?: () => void;
  onGoToSetup: () => void;
  onSessionStopped: (sessionId: string) => void;
  onLiveStateChange: (active: boolean) => void;
}

export function LiveInterviewPage({
  session,
  resume,
  aiStatus,
  authRequired = false,
  onUnauthorized,
  onGoToSetup,
  onSessionStopped,
  onLiveStateChange,
}: LiveInterviewPageProps) {
  const engineRef = useRef<IncomingAudioCaptureEngine | null>(null);
  if (!engineRef.current) engineRef.current = new IncomingAudioCaptureEngine();
  const wsRef = useRef<InterviewWsClient | null>(null);
  const transcriptEndRef = useRef<HTMLDivElement | null>(null);
  const answerScrollRef = useRef<HTMLDivElement | null>(null);

  const [status, setStatus] = useState<LiveStatus>('waiting_permission');
  const [audioConnected, setAudioConnected] = useState(false);
  const [wsConnected, setWsConnected] = useState(false);
  const [paused, setPaused] = useState(false);
  const [rms, setRms] = useState(0);
  const [peak, setPeak] = useState(0);
  const [isSilent, setIsSilent] = useState(true);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [warningMsg, setWarningMsg] = useState<string | null>(null);

  // Transcript & Q&A state
  const [transcripts, setTranscripts] = useState<TranscriptSegment[]>([]);
  const [partialText, setPartialText] = useState<string>('');
  const [qaItems, setQaItems] = useState<QuestionAnswerItem[]>([]);
  const [selectedQaId, setSelectedQaId] = useState<string | null>(null);
  const [answerFormat, setAnswerFormat] = useState<AnswerFormat>(session?.answer_format || 'quick');

  // Manual question & edit question
  const [manualQ, setManualQ] = useState('');
  const [editingQ, setEditingQ] = useState(false);
  const [editedQText, setEditedQText] = useState('');
  const [copied, setCopied] = useState(false);
  const [focusAnswerOnly, setFocusAnswerOnly] = useState(false);

  const activeQa = qaItems.find((q) => q.id === selectedQaId) || qaItems[qaItems.length - 1] || null;

  useEffect(() => {
    setAnswerFormat(session?.answer_format || 'quick');
  }, [session?.id, session?.answer_format]);

  useEffect(() => {
    onLiveStateChange(audioConnected && !paused);
  }, [audioConnected, paused, onLiveStateChange]);

  // Session timer when audio is connected
  useEffect(() => {
    if (!audioConnected) return;
    const t = window.setInterval(() => setElapsedSec((s) => s + 1), 1000);
    return () => window.clearInterval(t);
  }, [audioConnected]);

  // Auto-scroll transcript
  useEffect(() => {
    transcriptEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [transcripts, partialText]);

  // Connect authenticated WebSocket when session is present
  useEffect(() => {
    if (!session || !session.ws_token) return;
    const url = buildWsUrl(session.id, session.ws_token);
    const client = new InterviewWsClient(url, {
      onOpen: () => {
        setWsConnected(true);
        setErrorMsg(null);
      },
      onClose: () => {
        setWsConnected(false);
        setStatus((prev) => (prev === 'session_ended' ? prev : 'connection_lost'));
      },
      onError: () => {
        setWsConnected(false);
      },
      onUnauthorized: () => {
        clearAuthToken();
        onUnauthorized?.();
      },
      onEvent: (ev) => {
        const type = ev.type;
        if (type === 'connected') {
          setWsConnected(true);
          if (!ev.ai_configured) {
            setWarningMsg(
              'AI provider is not configured in backend .env. Audio capture and local diagnostics work, but live STT and AI answers require API credentials.'
            );
          }
        } else if (type === 'speech_state') {
          if (ev.speaking) {
            setStatus((prev) =>
              prev === 'generating_answer' || prev === 'paused' ? prev : 'speech_detected'
            );
          } else {
            setStatus((prev) =>
              prev === 'speech_detected' ? 'listening' : prev
            );
          }
        } else if (type === 'transcript_partial') {
          setPartialText(String(ev.text || ''));
        } else if (type === 'transcript_final') {
          setPartialText('');
          const seg: TranscriptSegment = {
            id: String(ev.id || crypto.randomUUID()),
            text: String(ev.text || ''),
            is_final: true,
            timestamp_ms: Number(ev.timestamp_ms || 0),
            duration_ms: Number(ev.duration_ms || 0),
            stt_latency_ms: ev.stt_latency_ms != null ? Number(ev.stt_latency_ms) : null,
            model_used: String(ev.model_used || ''),
          };
          setTranscripts((prev) => [...prev, seg]);
        } else if (type === 'question_detected') {
          const item: QuestionAnswerItem = {
            id: String(ev.id),
            question_text: String(ev.question_text || ''),
            question_type: String(ev.question_type || 'general'),
            detection_method: String(ev.detection_method || 'hybrid'),
            confidence: Number(ev.confidence || 0.8),
            is_follow_up: Boolean(ev.is_follow_up),
            source: String(ev.source || 'auto'),
            answer_text: '',
            answer_format: (ev.answer_format as AnswerFormat) || 'quick',
            relevant_resume_points: Array.isArray(ev.relevant_resume_points)
              ? (ev.relevant_resume_points as string[])
              : [],
            keywords: [],
            detection_latency_ms:
              ev.detection_latency_ms != null ? Number(ev.detection_latency_ms) : null,
            status: 'generating',
          };
          setQaItems((prev) => [...prev, item]);
          setSelectedQaId(item.id);
          setStatus('question_detected');
          answerScrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
        } else if (type === 'answer_start') {
          setStatus('generating_answer');
        } else if (type === 'answer_delta') {
          const qid = String(ev.id);
          const delta = String(ev.delta || '');
          setQaItems((prev) =>
            prev.map((q) => (q.id === qid ? { ...q, answer_text: q.answer_text + delta } : q))
          );
          setStatus('generating_answer');
        } else if (type === 'answer_complete') {
          const qid = String(ev.id);
          setQaItems((prev) =>
            prev.map((q) =>
              q.id === qid
                ? {
                    ...q,
                    answer_text: String(ev.answer_text ?? q.answer_text),
                    keywords: Array.isArray(ev.keywords) ? (ev.keywords as string[]) : [],
                    model_used: String(ev.model_used || ''),
                    first_token_latency_ms:
                      ev.first_token_latency_ms != null ? Number(ev.first_token_latency_ms) : null,
                    total_latency_ms:
                      ev.total_latency_ms != null ? Number(ev.total_latency_ms) : null,
                    status: 'ready',
                  }
                : q
            )
          );
          setStatus('answer_ready');
        } else if (type === 'answer_cancelled') {
          const qid = String(ev.id);
          setQaItems((prev) =>
            prev.map((q) => (q.id === qid ? { ...q, status: 'cancelled' } : q))
          );
        } else if (type === 'answer_error') {
          const qid = String(ev.id);
          const msg = String(ev.message || 'Failed to generate answer.');
          setQaItems((prev) =>
            prev.map((q) =>
              q.id === qid ? { ...q, status: 'error', error_message: msg } : q
            )
          );
          setErrorMsg(msg);
          setStatus('error');
        } else if (type === 'warning') {
          setWarningMsg(String(ev.message || ''));
        } else if (type === 'error') {
          setErrorMsg(String(ev.message || 'Stream error.'));
          setStatus('error');
        }
      },
    }, { accessToken: getAuthToken(), authRequired });
    client.connect();
    wsRef.current = client;

    return () => {
      client.close();
      wsRef.current = null;
      void engineRef.current?.disconnect();
    };
  }, [session?.id, session?.ws_token]);

  const handleConnectAudio = async () => {
    setErrorMsg(null);
    try {
      await engineRef.current!.connect({
        onLevel: (r, p, silent) => {
          setRms(r);
          setPeak(p);
          setIsSilent(silent);
        },
        onAudioChunk: (chunk) => {
          wsRef.current?.sendBinary(chunk.pcmBuffer);
        },
        onTrackEnded: (reason) => {
          setAudioConnected(false);
          setPaused(false);
          setRms(0);
          setPeak(0);
          setWarningMsg(reason);
          setStatus('connection_lost');
        },
        onError: (msg) => setErrorMsg(msg),
      });
      setAudioConnected(true);
      setPaused(false);
      setStatus('listening');
      wsRef.current?.sendJson({
        type: 'config',
        sample_rate: 16000,
        language: session?.language || 'en-IN',
        answer_format: answerFormat,
      });
    } catch (err) {
      setAudioConnected(false);
      setErrorMsg(err instanceof Error ? err.message : String(err));
      setStatus('error');
    }
  };

  const handleTogglePause = () => {
    const next = !paused;
    setPaused(next);
    wsRef.current?.sendJson({ type: next ? 'pause' : 'resume' });
    setStatus(next ? 'paused' : 'listening');
  };

  const handleStopSession = async () => {
    if (wsRef.current?.isOpen()) {
      wsRef.current.sendJson({ type: 'stop' });
      wsRef.current.close();
    }
    await engineRef.current?.disconnect();
    setAudioConnected(false);
    setPaused(false);
    setRms(0);
    setPeak(0);
    setStatus('session_ended');
    if (session) {
      try {
        await api.stopSession(session.id);
      } catch {
        // ignore if already stopped
      }
      onSessionStopped(session.id);
    }
  };

  const sendQuestion = (questionText: string, format: AnswerFormat = answerFormat, source = 'manual') => {
    const cleaned = questionText.trim();
    if (!cleaned) return;
    setErrorMsg(null);
    if (wsRef.current?.isOpen()) {
      wsRef.current.sendJson({
        type: 'manual_question',
        question: cleaned,
        answer_format: format,
        source,
      });
      return;
    }
    // Fallback REST call if WS is closed
    void (async () => {
      const tempId = crypto.randomUUID();
      setQaItems((prev) => [
        ...prev,
        {
          id: tempId,
          question_text: cleaned,
          question_type: 'general',
          detection_method: 'manual',
          confidence: 1,
          is_follow_up: false,
          source,
          answer_text: '',
          answer_format: format,
          relevant_resume_points: [],
          keywords: [],
          status: 'generating',
        },
      ]);
      setSelectedQaId(tempId);
      setStatus('generating_answer');
      try {
        const res = await api.generateAnswer({
          session_id: session?.id || null,
          resume_id: resume?.id || null,
          question: cleaned,
          answer_format: format,
          target_role: session?.target_role || 'Software Engineer',
          experience_level: session?.experience_level || 'Fresher / Entry-Level',
          previous_questions: qaItems.map((q) => q.question_text).slice(-5),
          source,
        });
        setQaItems((prev) =>
          prev.map((q) =>
            q.id === tempId
              ? {
                  ...q,
                  answer_text: res.answer,
                  relevant_resume_points: res.relevant_resume_points,
                  keywords: res.keywords,
                  model_used: res.model_used,
                  total_latency_ms: res.latency_ms,
                  status: 'ready',
                }
              : q
          )
        );
        setStatus('answer_ready');
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setQaItems((prev) =>
          prev.map((q) => (q.id === tempId ? { ...q, status: 'error', error_message: msg } : q))
        );
        setErrorMsg(msg);
        setStatus('error');
      }
    })();
  };

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualQ.trim()) return;
    sendQuestion(manualQ, answerFormat, 'manual');
    setManualQ('');
  };

  const handleFormatSwitch = (fmt: AnswerFormat) => {
    setAnswerFormat(fmt);
    wsRef.current?.sendJson({ type: 'config', answer_format: fmt });
    if (activeQa && activeQa.status !== 'generating') {
      sendQuestion(activeQa.question_text, fmt, 'regenerate');
    }
  };

  const handleCopy = async () => {
    if (!activeQa?.answer_text) return;
    await navigator.clipboard.writeText(activeQa.answer_text);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  if (!session) {
    return (
      <div className="mx-auto max-w-xl py-12">
        <EmptyState
          icon={<Radio className="h-7 w-7 text-indigo-500" />}
          title="No active mock interview session"
          description="Confirm consent, select your resume, and choose your target role on the Interview Setup page to open the Live Interview dashboard."
          action={
            <button
              onClick={onGoToSetup}
              className="rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-indigo-500"
            >
              Go to Interview Setup
            </button>
          }
        />
      </div>
    );
  }

  return (
    <div className="flex flex-col min-h-[calc(100vh-4.5rem)] lg:h-[calc(100vh-3rem)] gap-2.5 sm:gap-3">
      {/* Top Status Bar — always keeps compact audio controls + Answer Focus toggle visible */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 py-2 sm:px-4 sm:py-2.5 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <StatusBadge status={status} compact />
          <div className="min-w-0 hidden sm:block">
            <h1 className="text-sm font-semibold truncate">{session.title}</h1>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
              {session.target_role} • {session.language} • WS: {wsConnected ? 'Connected' : 'Disconnected'}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 text-xs">
          {/* Quick audio controls visible on small/minimized windows or in Focus Answer mode */}
          <div className={`flex items-center gap-1.5 ${focusAnswerOnly ? '' : 'lg:hidden'}`}>
            {!audioConnected ? (
              <button
                onClick={handleConnectAudio}
                className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-indigo-500"
              >
                <Radio className="h-3 w-3" />
                Connect
              </button>
            ) : (
              <>
                <button
                  onClick={handleTogglePause}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 px-2 py-1 text-[11px] font-medium"
                >
                  {paused ? <Play className="h-3 w-3 text-emerald-500" /> : <Pause className="h-3 w-3 text-amber-500" />}
                  {paused ? 'Resume' : 'Pause'}
                </button>
                <button
                  onClick={() => void handleStopSession()}
                  className="inline-flex items-center gap-1 rounded-lg bg-rose-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-rose-500"
                >
                  <Square className="h-3 w-3" />
                  Stop
                </button>
              </>
            )}
          </div>

          <button
            onClick={() => setFocusAnswerOnly((v) => !v)}
            className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
              focusAnswerOnly
                ? 'border-indigo-500 bg-indigo-600 text-white'
                : 'border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
            title="Show only the AI-generated answer"
          >
            {focusAnswerOnly ? <Minimize2 className="h-3 w-3" /> : <Maximize2 className="h-3 w-3" />}
            {focusAnswerOnly ? 'Show Panels' : 'Answer Only'}
          </button>

          <span className="font-mono text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 px-2 py-1 rounded-md text-[11px]">
            {formatDuration(elapsedSec)}
          </span>
          {!aiStatus?.configured && (
            <span className="rounded-full border border-amber-500/30 bg-amber-500/10 px-2.5 py-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-300">
              AI unconfigured
            </span>
          )}
        </div>
      </div>

      {/* Banners */}
      {warningMsg && (
        <div className="flex items-center justify-between gap-3 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3.5 py-2 text-xs text-amber-800 dark:text-amber-200">
          <span>{warningMsg}</span>
          <button onClick={() => setWarningMsg(null)} className="text-amber-600 hover:underline shrink-0">
            Dismiss
          </button>
        </div>
      )}
      {errorMsg && (
        <div className="flex items-center justify-between gap-3 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3.5 py-2 text-xs text-rose-700 dark:text-rose-200">
          <span className="flex items-center gap-2">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            {errorMsg}
          </span>
          <button onClick={() => setErrorMsg(null)} className="text-rose-500 hover:underline shrink-0">
            Dismiss
          </button>
        </div>
      )}

      {/* Answer-First Layout: On small/narrow windows AI Practice Answer renders FIRST with full height */}
      <div className={`grid flex-1 lg:min-h-0 gap-3 ${focusAnswerOnly ? 'grid-cols-1' : 'grid-cols-1 lg:grid-cols-12'}`}>
        {/* LEFT COLUMN (Audio & Session Controls): Hidden in Answer-Only mode, 3rd on narrow screens */}
        {!focusAnswerOnly && (
        <section className="order-3 lg:order-1 lg:col-span-3 flex flex-col gap-3 overflow-y-auto rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <div className="space-y-2.5">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Audio Control
            </h2>
            <WaveformCanvas analyser={engineRef.current?.getAnalyser() ?? null} active={audioConnected && !paused} height={70} />
            <AudioLevelMeter rms={rms} peak={peak} isSilent={isSilent} connected={audioConnected} />

            <div className="grid gap-2 pt-1">
              {!audioConnected ? (
                <button
                  onClick={handleConnectAudio}
                  className="flex w-full items-center justify-center gap-2 rounded-lg bg-indigo-600 px-3 py-2 text-xs font-semibold text-white hover:bg-indigo-500 transition-colors"
                >
                  <Radio className="h-3.5 w-3.5" />
                  Connect Audio
                </button>
              ) : (
                <div className="grid grid-cols-2 gap-2">
                  <button
                    onClick={handleTogglePause}
                    className="flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 px-2.5 py-2 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    {paused ? <Play className="h-3.5 w-3.5 text-emerald-500" /> : <Pause className="h-3.5 w-3.5 text-amber-500" />}
                    {paused ? 'Resume' : 'Pause'}
                  </button>
                  <button
                    onClick={() => void handleStopSession()}
                    className="flex items-center justify-center gap-1.5 rounded-lg bg-rose-600 px-2.5 py-2 text-xs font-semibold text-white hover:bg-rose-500"
                  >
                    <Square className="h-3.5 w-3.5" />
                    Stop
                  </button>
                </div>
              )}
              {!audioConnected && (
                <button
                  onClick={() => void handleStopSession()}
                  className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-rose-500/30 px-3 py-1.5 text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-500/10"
                >
                  End Session & View Summary
                </button>
              )}
            </div>
          </div>

          <hr className="border-slate-200 dark:border-slate-800" />

          {/* Resume Summary */}
          <div className="space-y-2 text-xs">
            <h2 className="font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
              <FileText className="h-3.5 w-3.5" />
              Active Resume
            </h2>
            {resume ? (
              <div className="space-y-1.5 rounded-lg bg-slate-50 dark:bg-slate-950/60 p-2.5 border border-slate-200 dark:border-slate-800">
                <div className="font-semibold truncate">{resume.structured_data?.name || resume.filename}</div>
                <div className="text-[11px] text-slate-500">
                  {resume.structured_data?.projects?.length || 0} projects •{' '}
                  {resume.structured_data?.technical_skills?.length || 0} skills
                </div>
                <div className="flex flex-wrap gap-1 pt-1">
                  {(resume.structured_data?.programming_languages || []).slice(0, 6).map((lang, i) => (
                    <span
                      key={i}
                      className="rounded bg-indigo-500/10 px-1.5 py-0.5 text-[10px] font-medium text-indigo-700 dark:text-indigo-300"
                    >
                      {lang}
                    </span>
                  ))}
                </div>
              </div>
            ) : (
              <p className="text-slate-500">No resume attached. General practice answers only.</p>
            )}
          </div>

          <hr className="border-slate-200 dark:border-slate-800" />

          {/* Question History List */}
          <div className="space-y-2 flex-1 min-h-0">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Question History ({qaItems.length})
            </h2>
            {qaItems.length === 0 ? (
              <p className="text-[11px] text-slate-500">
                Detected questions and manual questions will appear here.
              </p>
            ) : (
              <div className="space-y-1.5">
                {qaItems.map((q, idx) => (
                  <button
                    key={q.id}
                    onClick={() => {
                      setSelectedQaId(q.id);
                      setEditingQ(false);
                    }}
                    className={`w-full rounded-lg border p-2 text-left text-xs transition-colors ${
                      activeQa?.id === q.id
                        ? 'border-indigo-500/60 bg-indigo-500/10'
                        : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                    }`}
                  >
                    <div className="flex items-center justify-between text-[10px] text-slate-500 mb-0.5">
                      <span>Q{idx + 1} • {q.question_type}</span>
                      {q.is_follow_up && <span className="text-amber-500 font-semibold">follow-up</span>}
                    </div>
                    <div className="line-clamp-2 font-medium text-slate-800 dark:text-slate-200">
                      {q.question_text}
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        </section>
        )}

        {/* CENTER COLUMN (Live Transcript): Hidden in Answer-Only mode, 2nd on narrow screens */}
        {!focusAnswerOnly && (
        <section className="order-2 lg:order-2 lg:col-span-3 flex flex-col min-h-[260px] lg:min-h-0 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 px-4 py-2.5">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Live Transcript
            </h2>
            <span className="text-[11px] font-mono text-slate-400">
              {transcripts.length} segment{transcripts.length === 1 ? '' : 's'}
            </span>
          </div>

          <div className="flex-1 overflow-y-auto p-4 space-y-3">
            {transcripts.length === 0 && !partialText ? (
              <div className="py-10 text-center text-xs text-slate-500 dark:text-slate-400 space-y-1">
                <p className="font-medium text-slate-600 dark:text-slate-300">Waiting for incoming speech…</p>
                <p>Click <strong>Connect Audio</strong> and select your meeting tab or window with audio enabled.</p>
              </div>
            ) : (
              <>
                {transcripts.map((seg) => (
                  <div
                    key={seg.id}
                    className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-3 space-y-1"
                  >
                    <div className="flex items-center justify-between text-[10px] font-mono text-slate-400">
                      <span>{formatTimestampMs(seg.timestamp_ms)}</span>
                      {seg.stt_latency_ms != null && <span>STT {seg.stt_latency_ms}ms</span>}
                    </div>
                    <p className="text-sm leading-relaxed text-slate-800 dark:text-slate-100">{seg.text}</p>
                  </div>
                ))}
                {partialText && (
                  <div className="rounded-xl border border-dashed border-sky-500/40 bg-sky-500/5 p-3 text-sm italic text-slate-600 dark:text-slate-300">
                    {partialText}…
                  </div>
                )}
                <div ref={transcriptEndRef} />
              </>
            )}
          </div>

          {/* Manual Question Entry Fallback */}
          <form
            onSubmit={handleManualSubmit}
            className="border-t border-slate-200 dark:border-slate-800 p-3 bg-slate-50/50 dark:bg-slate-950/40"
          >
            <label className="block text-[10px] font-semibold uppercase tracking-wider text-slate-400 mb-1.5">
              Manual Question Fallback
            </label>
            <div className="flex gap-2">
              <input
                value={manualQ}
                onChange={(e) => setManualQ(e.target.value)}
                placeholder="Type or paste an interview question…"
                className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs focus:border-indigo-500 focus:outline-none"
              />
              <button
                type="submit"
                disabled={!manualQ.trim()}
                className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-3 py-2 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-40"
              >
                <Send className="h-3.5 w-3.5" />
                Ask
              </button>
            </div>
          </form>
        </section>
        )}

        {/* PRIMARY PANEL: AI-Generated Answer (FIRST on narrow/minimized windows, largest on desktop) */}
        <section
          className={`order-1 lg:order-3 flex flex-col rounded-2xl border border-indigo-500/30 dark:border-indigo-500/30 bg-white dark:bg-slate-900 overflow-hidden shadow-sm ${
            focusAnswerOnly
              ? 'min-h-[calc(100vh-8rem)] lg:min-h-0'
              : 'lg:col-span-6 min-h-[55vh] lg:min-h-0'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 px-4 py-2.5">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-indigo-600 dark:text-indigo-300">
              <Sparkles className="h-4 w-4" />
              AI Practice Answer
            </div>
            <div className="flex items-center gap-1.5">
              <button
                onClick={handleCopy}
                disabled={!activeQa?.answer_text}
                className="inline-flex items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 px-2 py-1 text-[11px] font-medium hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40"
              >
                {copied ? <Check className="h-3 w-3 text-emerald-500" /> : <Copy className="h-3 w-3" />}
                {copied ? 'Copied' : 'Copy'}
              </button>
              <button
                onClick={() => activeQa && sendQuestion(activeQa.question_text, answerFormat, 'regenerate')}
                disabled={!activeQa || activeQa.status === 'generating'}
                className="inline-flex items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 px-2 py-1 text-[11px] font-medium hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40"
              >
                <RefreshCw className={`h-3 w-3 ${activeQa?.status === 'generating' ? 'animate-spin' : ''}`} />
                Regenerate
              </button>
            </div>
          </div>

          {/* Format Quick Controls */}
          <div className="flex flex-wrap gap-1.5 border-b border-slate-200 dark:border-slate-800 px-4 py-2 bg-slate-50/50 dark:bg-slate-950/30">
            {(['quick', 'detailed', 'hr', 'technical', 'project', 'star'] as AnswerFormat[]).map((fmt) => (
              <button
                key={fmt}
                onClick={() => handleFormatSwitch(fmt)}
                className={`rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors ${
                  answerFormat === fmt
                    ? 'bg-indigo-600 text-white'
                    : 'bg-slate-200/70 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-300/70 dark:hover:bg-slate-700'
                }`}
              >
                {ANSWER_FORMAT_LABELS[fmt]}
              </button>
            ))}
          </div>

          <div ref={answerScrollRef} className="flex-1 overflow-y-auto p-3.5 sm:p-5 space-y-3.5 sm:space-y-4">
            {!activeQa ? (
              <div className="py-16 text-center space-y-2">
                <Sparkles className="mx-auto h-8 w-8 text-indigo-500/40" />
                <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                  Ready to assist with practice answers
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 max-w-xs mx-auto">
                  When a complete question is detected (or typed manually), a resume-grounded answer streams here progressively.
                </p>
              </div>
            ) : (
              <>
                {/* Active Question Card */}
                <div className="rounded-xl border border-indigo-500/20 bg-indigo-500/5 p-3.5 space-y-2">
                  <div className="flex items-center justify-between text-[11px] text-indigo-700 dark:text-indigo-300">
                    <span className="font-semibold uppercase tracking-wide">
                      {activeQa.question_type} question
                      {activeQa.is_follow_up ? ' • Follow-up' : ''}
                    </span>
                    <button
                      onClick={() => {
                        setEditingQ((v) => !v);
                        setEditedQText(activeQa.question_text);
                      }}
                      className="inline-flex items-center gap-1 hover:underline"
                    >
                      <Edit3 className="h-3 w-3" />
                      Edit
                    </button>
                  </div>
                  {editingQ ? (
                    <div className="flex gap-2">
                      <input
                        value={editedQText}
                        onChange={(e) => setEditedQText(e.target.value)}
                        className="flex-1 rounded-lg border border-indigo-400 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs"
                      />
                      <button
                        onClick={() => {
                          setEditingQ(false);
                          sendQuestion(editedQText, answerFormat, 'edited');
                        }}
                        className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white"
                      >
                        Re-run
                      </button>
                    </div>
                  ) : (
                    <p className="text-sm font-semibold text-slate-900 dark:text-white">
                      {activeQa.question_text}
                    </p>
                  )}
                </div>

                {/* Streaming Answer Body */}
                {activeQa.status === 'error' ? (
                  <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-xs text-rose-700 dark:text-rose-300">
                    {activeQa.error_message || 'Unable to generate answer. Check AI provider settings.'}
                  </div>
                ) : activeQa.answer_text ? (
                  <RichAnswerText text={activeQa.answer_text} />
                ) : (
                  <div className="flex items-center gap-2 text-xs text-indigo-500 py-4">
                    <RefreshCw className="h-4 w-4 animate-spin" />
                    Streaming resume-grounded answer…
                  </div>
                )}

                {/* Keywords */}
                {activeQa.keywords?.length > 0 && (
                  <div className="space-y-1.5 pt-2">
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                      Key Terms
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {activeQa.keywords.map((kw, i) => (
                        <span
                          key={i}
                          className="rounded-md bg-sky-500/10 border border-sky-500/20 px-2 py-0.5 text-[11px] font-medium text-sky-700 dark:text-sky-300"
                        >
                          {kw}
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {/* Relevant Resume Points */}
                {activeQa.relevant_resume_points?.length > 0 && (
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-3 space-y-1.5">
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                      Grounded in Your Resume
                    </div>
                    <ul className="space-y-1 text-xs text-slate-600 dark:text-slate-300">
                      {activeQa.relevant_resume_points.map((pt, i) => (
                        <li key={i}>• {pt}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </>
            )}
          </div>

          {/* Footer Disclaimer & Measured Latency */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 dark:border-slate-800 px-4 py-2 text-[10px] text-slate-400 bg-slate-50/40 dark:bg-slate-950/40">
            <span>AI-generated practice suggestion — speak in your own words.</span>
            {activeQa && (activeQa.first_token_latency_ms != null || activeQa.total_latency_ms != null) && (
              <span className="font-mono">
                {activeQa.first_token_latency_ms != null ? `TTFT ${activeQa.first_token_latency_ms}ms` : ''}
                {activeQa.total_latency_ms != null ? ` • Total ${activeQa.total_latency_ms}ms` : ''}
              </span>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
