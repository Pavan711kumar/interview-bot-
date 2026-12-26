import { useState } from 'react';
import {
  ArrowRight,
  AudioWaveform,
  Clock,
  FileText,
  MessageSquareText,
  PlayCircle,
  Plus,
  UserCircle2,
} from 'lucide-react';
import { api } from '../services/api';
import type { InterviewSession, ResumeItem, StudentProfile } from '../types';
import { formatDate, formatDuration } from '../utils/format';
import type { PageRoute } from '../components/Layout';
import { EmptyState } from '../components/EmptyState';

interface DashboardPageProps {
  profiles: StudentProfile[];
  activeProfile: StudentProfile | null;
  onSelectProfile: (profile: StudentProfile) => void;
  onProfileCreated: (profile: StudentProfile) => void;
  resumes: ResumeItem[];
  sessions: InterviewSession[];
  onNavigate: (page: PageRoute) => void;
  onOpenSession: (sessionId: string) => void;
}

export function DashboardPage({
  profiles,
  activeProfile,
  onSelectProfile,
  onProfileCreated,
  resumes,
  sessions,
  onNavigate,
  onOpenSession,
}: DashboardPageProps) {
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const [newRole, setNewRole] = useState('Software Engineer');
  const [err, setErr] = useState<string | null>(null);

  const totalQuestions = sessions.reduce((acc, s) => acc + (s.summary_data?.total_questions || 0), 0);
  const totalMinutes = Math.round(
    sessions.reduce((acc, s) => acc + (s.duration_seconds || 0), 0) / 60
  );
  const activeResume = resumes[0] || null;

  const handleCreateProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    setErr(null);
    try {
      const created = await api.createProfile({
        name: newName.trim(),
        target_role: newRole.trim() || 'Software Engineer',
        experience_level: 'Fresher / Entry-Level',
        default_answer_format: 'quick',
        default_language: 'en-IN',
      });
      onProfileCreated(created);
      setNewName('');
      setCreating(false);
    } catch (error) {
      setErr(error instanceof Error ? error.message : String(error));
    }
  };

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      {/* Hero Banner */}
      <div className="relative overflow-hidden rounded-2xl border border-indigo-500/20 bg-gradient-to-br from-indigo-600/15 via-slate-900/5 to-sky-500/10 dark:from-indigo-950/70 dark:via-slate-900 dark:to-sky-950/40 p-6">
        <div className="flex flex-wrap items-center justify-between gap-6">
          <div className="space-y-2 max-w-2xl">
            <div className="inline-flex items-center gap-1.5 rounded-full bg-indigo-500/15 px-3 py-0.5 text-xs font-semibold text-indigo-700 dark:text-indigo-300">
              Consensual Mock Interview Coach
            </div>
            <h1 className="text-2xl md:text-3xl font-bold tracking-tight">
              Welcome{activeProfile ? `, ${activeProfile.name}` : ' to Mock Interview AI Assistant'}
            </h1>
            <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              Capture incoming audio from Google Meet, Zoom, or Teams with explicit permission, transcribe questions live,
              and get personalized practice answers grounded strictly in your uploaded resume.
            </p>
          </div>
          <div className="flex flex-wrap gap-2.5">
            <button
              onClick={() => onNavigate('setup')}
              className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-indigo-500 transition-colors"
            >
              <PlayCircle className="h-4 w-4" />
              Start Mock Interview
            </button>
            <button
              onClick={() => onNavigate('diagnostics')}
              className="inline-flex items-center gap-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white/80 dark:bg-slate-900/80 px-4 py-2.5 text-sm font-medium hover:bg-white dark:hover:bg-slate-800 transition-colors"
            >
              <AudioWaveform className="h-4 w-4 text-sky-500" />
              Audio Diagnostics
            </button>
          </div>
        </div>
      </div>

      {/* Stats Grid */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Resume Status</span>
            <FileText className="h-4 w-4 text-indigo-500" />
          </div>
          <div className="mt-2 text-lg font-bold truncate">
            {activeResume ? 'Uploaded' : 'Missing'}
          </div>
          <div className="mt-0.5 text-xs text-slate-500 truncate">
            {activeResume ? activeResume.filename : 'Upload PDF, DOCX, or TXT'}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Practice Sessions</span>
            <PlayCircle className="h-4 w-4 text-emerald-500" />
          </div>
          <div className="mt-2 text-2xl font-bold">{sessions.length}</div>
          <div className="mt-0.5 text-xs text-slate-500">Recorded mock runs</div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Questions Practiced</span>
            <MessageSquareText className="h-4 w-4 text-sky-500" />
          </div>
          <div className="mt-2 text-2xl font-bold">{totalQuestions}</div>
          <div className="mt-0.5 text-xs text-slate-500">Detected & manual</div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Total Practice Time</span>
            <Clock className="h-4 w-4 text-amber-500" />
          </div>
          <div className="mt-2 text-2xl font-bold">{totalMinutes} min</div>
          <div className="mt-0.5 text-xs text-slate-500">Across all sessions</div>
        </div>
      </div>

      {/* Student Profile & Recent Sessions */}
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold flex items-center gap-2">
              <UserCircle2 className="h-4 w-4 text-indigo-500" />
              Student Profile
            </h2>
            <button
              onClick={() => setCreating((v) => !v)}
              className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:bg-indigo-500/10"
            >
              <Plus className="h-3.5 w-3.5" />
              New
            </button>
          </div>

          {creating && (
            <form onSubmit={handleCreateProfile} className="space-y-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-3">
              <input
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="Student name"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs focus:border-indigo-500 focus:outline-none"
                required
              />
              <input
                value={newRole}
                onChange={(e) => setNewRole(e.target.value)}
                placeholder="Target job role"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs focus:border-indigo-500 focus:outline-none"
              />
              {err && <p className="text-xs text-rose-500">{err}</p>}
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setCreating(false)}
                  className="rounded-md px-2.5 py-1 text-xs text-slate-500 hover:bg-slate-200/60 dark:hover:bg-slate-800"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="rounded-md bg-indigo-600 px-3 py-1 text-xs font-medium text-white hover:bg-indigo-500"
                >
                  Create
                </button>
              </div>
            </form>
          )}

          {profiles.length > 0 ? (
            <div className="space-y-2">
              {profiles.map((p) => {
                const selected = activeProfile?.id === p.id;
                return (
                  <button
                    key={p.id}
                    onClick={() => onSelectProfile(p)}
                    className={`w-full rounded-xl border p-3 text-left transition-colors ${
                      selected
                        ? 'border-indigo-500/60 bg-indigo-500/10'
                        : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                    }`}
                  >
                    <div className="text-sm font-semibold">{p.name}</div>
                    <div className="text-xs text-slate-500 dark:text-slate-400">
                      {p.target_role} • {p.experience_level}
                    </div>
                  </button>
                );
              })}
            </div>
          ) : (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              No profile yet. Click <strong>New</strong> to create a student profile and personalize defaults.
            </p>
          )}

          <button
            onClick={() => onNavigate('resumes')}
            className="flex w-full items-center justify-between rounded-lg border border-slate-200 dark:border-slate-800 px-3 py-2 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800/70"
          >
            <span>Manage Resume ({resumes.length})</span>
            <ArrowRight className="h-3.5 w-3.5 text-slate-400" />
          </button>
        </div>

        <div className="lg:col-span-2 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold">Recent Practice Sessions</h2>
            <button
              onClick={() => onNavigate('history')}
              className="text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:underline"
            >
              View all
            </button>
          </div>

          {sessions.length > 0 ? (
            <div className="divide-y divide-slate-200 dark:divide-slate-800">
              {sessions.slice(0, 5).map((s) => (
                <button
                  key={s.id}
                  onClick={() => onOpenSession(s.id)}
                  className="flex w-full items-center justify-between gap-4 py-3 text-left hover:bg-slate-50/70 dark:hover:bg-slate-800/40 rounded-lg px-2 transition-colors"
                >
                  <div className="min-w-0">
                    <div className="text-sm font-semibold truncate">{s.title}</div>
                    <div className="text-xs text-slate-500 dark:text-slate-400">
                      {s.target_role} • {formatDate(s.started_at)}
                    </div>
                  </div>
                  <div className="flex items-center gap-3 shrink-0 text-xs">
                    <span className="rounded-full bg-slate-100 dark:bg-slate-800 px-2.5 py-0.5 font-medium">
                      {s.summary_data?.total_questions ?? 0} Qs
                    </span>
                    <span className="font-mono text-slate-500">
                      {formatDuration(s.duration_seconds)}
                    </span>
                  </div>
                </button>
              ))}
            </div>
          ) : (
            <EmptyState
              icon={<PlayCircle className="h-6 w-6" />}
              title="No mock interviews yet"
              description="Upload your resume, check your audio in Audio Diagnostics, and launch your first consensual mock interview session."
              action={
                <button
                  onClick={() => onNavigate('setup')}
                  className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-500"
                >
                  Start First Session
                </button>
              }
            />
          )}
        </div>
      </div>
    </div>
  );
}
