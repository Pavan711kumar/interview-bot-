import { useEffect, useState } from 'react';
import { Clock, History, Lightbulb, MessageSquareText, Trash2 } from 'lucide-react';
import { EmptyState } from '../components/EmptyState';
import { RichAnswerText } from '../components/RichAnswerText';
import { api } from '../services/api';
import type { InterviewSession, InterviewSessionDetail } from '../types';
import { formatDate, formatDuration } from '../utils/format';

interface HistoryPageProps {
  sessions: InterviewSession[];
  initialSessionId?: string | null;
  onSessionsChange: () => Promise<void>;
}

export function HistoryPage({ sessions, initialSessionId, onSessionsChange }: HistoryPageProps) {
  const [selectedId, setSelectedId] = useState<string | null>(initialSessionId || sessions[0]?.id || null);
  const [detail, setDetail] = useState<InterviewSessionDetail | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (initialSessionId) setSelectedId(initialSessionId);
  }, [initialSessionId]);

  useEffect(() => {
    if (!selectedId) {
      setDetail(null);
      return;
    }
    let active = true;
    setLoading(true);
    api
      .getSession(selectedId)
      .then((res) => {
        if (active) setDetail(res);
      })
      .catch(() => {
        if (active) setDetail(null);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [selectedId]);

  const handleDelete = async (id: string) => {
    await api.deleteSession(id);
    await onSessionsChange();
    if (selectedId === id) {
      setSelectedId(null);
      setDetail(null);
    }
  };

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight flex items-center gap-2.5">
          <History className="h-6 w-6 text-indigo-500" />
          Interview History
        </h1>
        <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
          Review detected questions, AI practice suggestions, topics covered, and preparation recommendations.
        </p>
      </div>

      {sessions.length === 0 ? (
        <EmptyState
          icon={<History className="h-6 w-6" />}
          title="No recorded sessions yet"
          description="Complete a mock interview practice session to view transcripts, questions, and recommendations here."
        />
      ) : (
        <div className="grid gap-6 lg:grid-cols-3">
          {/* Session List */}
          <div className="space-y-2.5">
            {sessions.map((s) => {
              const active = selectedId === s.id;
              return (
                <div
                  key={s.id}
                  onClick={() => setSelectedId(s.id)}
                  className={`cursor-pointer rounded-xl border p-3.5 transition-colors ${
                    active
                      ? 'border-indigo-500 bg-indigo-500/10'
                      : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-slate-300 dark:hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="truncate text-sm font-semibold">{s.title}</div>
                      <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                        {s.target_role}
                      </div>
                      <div className="mt-1.5 flex items-center gap-3 text-[11px] text-slate-500 font-mono">
                        <span>{formatDate(s.started_at)}</span>
                        <span>{formatDuration(s.duration_seconds)}</span>
                      </div>
                    </div>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleDelete(s.id);
                      }}
                      title="Delete session"
                      className="rounded p-1 text-slate-400 hover:bg-rose-500/15 hover:text-rose-500"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Session Detail */}
          <div className="lg:col-span-2 space-y-4">
            {loading ? (
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-center text-sm text-slate-500">
                Loading session details…
              </div>
            ) : !detail ? (
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-center text-sm text-slate-500">
                Select a session to inspect details.
              </div>
            ) : (
              <>
                <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <h2 className="text-lg font-bold">{detail.title}</h2>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {detail.target_role} • {detail.interview_type} • {detail.experience_level}
                      </p>
                    </div>
                    <div className="flex items-center gap-3 text-xs font-mono">
                      <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 dark:bg-slate-800 px-3 py-1">
                        <Clock className="h-3.5 w-3.5" />
                        {formatDuration(detail.duration_seconds)}
                      </span>
                      <span className="inline-flex items-center gap-1 rounded-full bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 px-3 py-1">
                        <MessageSquareText className="h-3.5 w-3.5" />
                        {detail.qa_items.length} questions
                      </span>
                    </div>
                  </div>

                  {/* Scope disclosure */}
                  <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-3 text-xs text-slate-600 dark:text-slate-400">
                    {detail.summary_data?.evaluation_scope_note ||
                      'Student spoken delivery is NOT evaluated because microphone audio is excluded by default.'}
                  </div>

                  {/* Topics & Measured Latency */}
                  <div className="flex flex-wrap gap-2">
                    {Object.entries(detail.summary_data?.topics_covered || {}).map(([topic, count]) => (
                      <span
                        key={topic}
                        className="rounded-full bg-sky-500/10 border border-sky-500/20 px-2.5 py-0.5 text-xs font-medium text-sky-700 dark:text-sky-300"
                      >
                        {topic}: {count}
                      </span>
                    ))}
                    {detail.summary_data?.avg_stt_latency_ms != null && (
                      <span className="rounded-full bg-slate-100 dark:bg-slate-800 px-2.5 py-0.5 text-xs font-mono">
                        Avg STT: {detail.summary_data.avg_stt_latency_ms}ms
                      </span>
                    )}
                    {detail.summary_data?.avg_first_token_latency_ms != null && (
                      <span className="rounded-full bg-slate-100 dark:bg-slate-800 px-2.5 py-0.5 text-xs font-mono">
                        Avg TTFT: {detail.summary_data.avg_first_token_latency_ms}ms
                      </span>
                    )}
                  </div>

                  {/* Recommendations */}
                  {detail.summary_data?.recommendations && detail.summary_data.recommendations.length > 0 && (
                    <div className="space-y-1.5">
                      <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                        <Lightbulb className="h-3.5 w-3.5 text-amber-500" />
                        Preparation Recommendations
                      </h3>
                      <ul className="space-y-1 text-xs text-slate-600 dark:text-slate-300">
                        {detail.summary_data.recommendations.map((rec, i) => (
                          <li key={i}>• {rec}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>

                {/* Q&A Transcript */}
                <div className="space-y-3">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                    Questions & Generated Practice Answers
                  </h3>
                  {detail.qa_items.length === 0 ? (
                    <p className="text-xs text-slate-500">No questions captured in this session.</p>
                  ) : (
                    detail.qa_items.map((qa, idx) => (
                      <div
                        key={qa.id}
                        className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3"
                      >
                        <div>
                          <span className="text-[10px] font-semibold uppercase tracking-wider text-indigo-500">
                            Q{idx + 1} • {qa.question_type} • {qa.answer_format}
                          </span>
                          <h4 className="mt-0.5 text-sm font-semibold">{qa.question_text}</h4>
                        </div>
                        {qa.answer_text ? (
                          <RichAnswerText text={qa.answer_text} />
                        ) : (
                          <p className="text-xs text-rose-500">{qa.error_message || 'No answer generated.'}</p>
                        )}
                      </div>
                    ))
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
