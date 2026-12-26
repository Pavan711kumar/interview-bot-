import type { LiveStatus } from '../types';

const STATUS_CONFIG: Record<
  LiveStatus,
  { label: string; dot: string; bg: string; pulse?: boolean }
> = {
  waiting_permission: {
    label: 'Waiting for permission',
    dot: 'bg-slate-400',
    bg: 'bg-slate-500/10 text-slate-600 dark:text-slate-300 border-slate-500/20',
  },
  audio_connected: {
    label: 'Audio connected',
    dot: 'bg-sky-400',
    bg: 'bg-sky-500/10 text-sky-700 dark:text-sky-300 border-sky-500/25',
  },
  listening: {
    label: 'Listening',
    dot: 'bg-emerald-400',
    bg: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/25',
    pulse: true,
  },
  speech_detected: {
    label: 'Speech detected',
    dot: 'bg-teal-400',
    bg: 'bg-teal-500/15 text-teal-700 dark:text-teal-200 border-teal-500/30',
    pulse: true,
  },
  question_detected: {
    label: 'Question detected',
    dot: 'bg-amber-400',
    bg: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30',
    pulse: true,
  },
  generating_answer: {
    label: 'Generating answer',
    dot: 'bg-indigo-400',
    bg: 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border-indigo-500/30',
    pulse: true,
  },
  answer_ready: {
    label: 'Answer ready',
    dot: 'bg-emerald-400',
    bg: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/25',
  },
  paused: {
    label: 'Paused',
    dot: 'bg-amber-400',
    bg: 'bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/25',
  },
  connection_lost: {
    label: 'Connection lost',
    dot: 'bg-orange-500',
    bg: 'bg-orange-500/15 text-orange-700 dark:text-orange-300 border-orange-500/30',
  },
  error: {
    label: 'Error',
    dot: 'bg-rose-500',
    bg: 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30',
  },
  session_ended: {
    label: 'Session ended',
    dot: 'bg-slate-400',
    bg: 'bg-slate-500/10 text-slate-600 dark:text-slate-400 border-slate-500/20',
  },
};

export function StatusBadge({ status, compact = false }: { status: LiveStatus; compact?: boolean }) {
  const cfg = STATUS_CONFIG[status] || STATUS_CONFIG.waiting_permission;
  return (
    <span
      className={`inline-flex items-center gap-2 rounded-full border font-medium ${cfg.bg} ${
        compact ? 'px-2.5 py-0.5 text-xs' : 'px-3 py-1 text-xs'
      }`}
    >
      <span className="relative flex h-2 w-2">
        {cfg.pulse && (
          <span className={`absolute inline-flex h-full w-full rounded-full ${cfg.dot} animate-pulse-ring`} />
        )}
        <span className={`relative inline-flex h-2 w-2 rounded-full ${cfg.dot}`} />
      </span>
      {cfg.label}
    </span>
  );
}
