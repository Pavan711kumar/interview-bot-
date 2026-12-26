import { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  RefreshCw,
  Settings,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { api } from '../services/api';
import type { AIStatus } from '../types';

interface SettingsPageProps {
  aiStatus: AIStatus | null;
  onRefreshAIStatus: () => Promise<void>;
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
  onDataCleared: () => Promise<void>;
}

export function SettingsPage({
  aiStatus,
  onRefreshAIStatus,
  theme,
  onToggleTheme,
  onDataCleared,
}: SettingsPageProps) {
  const [checking, setChecking] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [confirmText, setConfirmText] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleValidate = async () => {
    setChecking(true);
    setError(null);
    try {
      await onRefreshAIStatus();
      setNotice('Checked backend AI configuration and model availability.');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setChecking(false);
    }
  };

  const handleDeleteAll = async () => {
    if (confirmText !== 'DELETE') return;
    setClearing(true);
    setError(null);
    setNotice(null);
    try {
      await api.deleteAllData();
      setConfirmText('');
      await onDataCleared();
      setNotice('All local profiles, resumes, sessions, and transcripts have been permanently deleted.');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setClearing(false);
    }
  };

  const statusOk = aiStatus?.validation_status === 'valid';

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight flex items-center gap-2.5">
          <Settings className="h-6 w-6 text-indigo-500" />
          Settings & Privacy
        </h1>
        <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
          Inspect backend AI provider health, transcription adapter mode, theme, and local data deletion controls.
        </p>
      </div>

      {notice && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-700 dark:text-emerald-300">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          {notice}
        </div>
      )}
      {error && (
        <div className="flex items-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-700 dark:text-rose-300">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          {error}
        </div>
      )}

      {/* AI Provider Status */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-sm font-semibold flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-indigo-500" />
            Backend AI Provider Configuration
          </h2>
          <button
            onClick={handleValidate}
            disabled={checking}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${checking ? 'animate-spin' : ''}`} />
            Verify Credentials
          </button>
        </div>

        <p className="text-xs text-slate-500 dark:text-slate-400">
          API keys live strictly in the backend <code className="font-mono">.env</code> file and are never exposed to browser JavaScript.
        </p>

        {aiStatus ? (
          <div className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2 text-xs">
              <div className="rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 p-3">
                <span className="text-slate-500">AI_PROVIDER</span>
                <div className="mt-1 font-mono font-semibold">{aiStatus.provider}</div>
              </div>
              <div className="rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 p-3">
                <span className="text-slate-500">AI_API_KEY (masked)</span>
                <div className="mt-1 font-mono">{aiStatus.key_masked || 'not set'}</div>
              </div>
              <div className="rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 p-3">
                <span className="text-slate-500">AI_ANSWER_MODEL</span>
                <div className="mt-1 font-mono">{aiStatus.answer_model || 'not set'}</div>
              </div>
              <div className="rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 p-3">
                <span className="text-slate-500">AI_TRANSCRIPTION_MODEL</span>
                <div className="mt-1 font-mono">{aiStatus.transcription_model || 'not set'}</div>
              </div>
            </div>

            <div
              className={`rounded-xl border p-3.5 text-xs ${
                statusOk
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                  : 'border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-200'
              }`}
            >
              <div className="font-semibold uppercase tracking-wide mb-0.5">
                Status: {aiStatus.validation_status}
              </div>
              <p>{aiStatus.validation_message}</p>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/50 p-3.5 text-xs space-y-1">
              <div className="font-semibold text-slate-700 dark:text-slate-200">
                Transcription Adapter Mode: <span className="font-mono">{aiStatus.stt_mode}</span>
              </div>
              <p className="text-slate-600 dark:text-slate-400">{aiStatus.stt_notes}</p>
            </div>
          </div>
        ) : (
          <p className="text-xs text-slate-500">Loading AI configuration status…</p>
        )}
      </div>

      {/* Appearance */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 flex items-center justify-between">
        <div>
          <h2 className="text-sm font-semibold">Appearance</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Toggle between distraction-free dark mode and crisp light mode.
          </p>
        </div>
        <button
          onClick={onToggleTheme}
          className="rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
        >
          Switch to {theme === 'dark' ? 'Light' : 'Dark'} Theme
        </button>
      </div>

      {/* Privacy & Data Deletion */}
      <div className="rounded-2xl border border-rose-500/25 bg-white dark:bg-slate-900 p-5 space-y-4">
        <div>
          <h2 className="text-sm font-semibold text-rose-600 dark:text-rose-400 flex items-center gap-2">
            <Trash2 className="h-4 w-4" />
            Privacy & Local Data Deletion
          </h2>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Raw audio is never saved to disk by default. Use this control to permanently erase all locally stored profiles, resumes, sessions, and transcripts from SQLite.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <input
            value={confirmText}
            onChange={(e) => setConfirmText(e.target.value)}
            placeholder="Type DELETE to confirm"
            className="rounded-lg border border-rose-500/30 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs focus:border-rose-500 focus:outline-none"
          />
          <button
            disabled={confirmText !== 'DELETE' || clearing}
            onClick={handleDeleteAll}
            className="rounded-lg bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-500 disabled:opacity-40"
          >
            {clearing ? 'Deleting…' : 'Delete All Local Data'}
          </button>
        </div>
      </div>
    </div>
  );
}
