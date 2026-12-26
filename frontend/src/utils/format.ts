export function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function formatTimestampMs(ms: number): string {
  return formatDuration(Math.floor(ms / 1000));
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function rmsToDbfs(rms: number): number {
  if (rms <= 1e-6) return -96;
  return Math.max(-96, Math.round(20 * Math.log10(rms) * 10) / 10);
}

export const ANSWER_FORMAT_LABELS: Record<string, string> = {
  quick: 'Quick Answer',
  detailed: 'Detailed Answer',
  hr: 'HR Answer',
  technical: 'Technical Answer',
  project: 'Project-Based',
  star: 'STAR Format',
};

export const LANGUAGE_LABELS: Record<string, string> = {
  'en-IN': 'English (India)',
  en: 'English (Global)',
  'en-US': 'English (US)',
  'en-GB': 'English (UK)',
};
