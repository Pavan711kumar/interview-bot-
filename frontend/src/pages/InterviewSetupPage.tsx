import { useEffect, useState } from 'react';
import { AlertTriangle, PlayCircle, ShieldCheck } from 'lucide-react';
import { api } from '../services/api';
import type { AnswerFormat, InterviewSession, LanguageCode, ResumeItem, StudentProfile } from '../types';
import { ANSWER_FORMAT_LABELS, LANGUAGE_LABELS } from '../utils/format';

interface InterviewSetupPageProps {
  activeProfile: StudentProfile | null;
  resumes: ResumeItem[];
  onSessionStarted: (session: InterviewSession, resume: ResumeItem | null) => void;
}

export function InterviewSetupPage({
  activeProfile,
  resumes,
  onSessionStarted,
}: InterviewSetupPageProps) {
  const [title, setTitle] = useState('Mock Interview Practice');
  const [resumeId, setResumeId] = useState<string>(resumes[0]?.id || '');
  const [resumeTouched, setResumeTouched] = useState(false);

  // Auto-select the latest resume when resumes load after initial mount,
  // unless the user explicitly changed the dropdown (e.g., chose "No resume").
  useEffect(() => {
    if (resumeTouched) return;
    if (!resumeId && resumes.length > 0) {
      setResumeId(resumes[0].id);
    }
  }, [resumes, resumeId, resumeTouched]);
  const [targetRole, setTargetRole] = useState(activeProfile?.target_role || 'Software Engineer');
  const [interviewType, setInterviewType] = useState('Mixed (Technical + HR)');
  const [experienceLevel, setExperienceLevel] = useState(activeProfile?.experience_level || 'Fresher / Entry-Level');
  const [answerFormat, setAnswerFormat] = useState<AnswerFormat>(activeProfile?.default_answer_format || 'quick');
  const [language, setLanguage] = useState<LanguageCode>(activeProfile?.default_language || 'en-IN');
  const [audioSourceHint, setAudioSourceHint] = useState('Google Meet Web (Browser Tab Audio)');
  const [consent, setConsent] = useState(false);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!consent) {
      setError('You must confirm participant consent before starting the live session.');
      return;
    }
    setStarting(true);
    try {
      const session = await api.createSession({
        profile_id: activeProfile?.id || null,
        resume_id: resumeId || null,
        title: title.trim() || 'Mock Interview Practice',
        target_role: targetRole.trim() || 'Software Engineer',
        interview_type: interviewType,
        experience_level: experienceLevel,
        answer_format: answerFormat,
        language,
        audio_source_hint: audioSourceHint,
        consent_confirmed: true,
      });
      const chosenResume = resumes.find((r) => r.id === resumeId) || null;
      onSessionStarted(session, chosenResume);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setStarting(false);
    }
  };

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight flex items-center gap-2.5">
          <PlayCircle className="h-6 w-6 text-indigo-500" />
          Interview Setup
        </h1>
        <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
          Configure role context, resume grounding, answer style, and consent before opening the Live Interview Dashboard.
        </p>
      </div>

      <form
        onSubmit={handleSubmit}
        className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-5"
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="space-y-1.5 text-xs">
            <span className="font-semibold text-slate-700 dark:text-slate-300">Session Title</span>
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
            />
          </label>
          <label className="space-y-1.5 text-xs">
            <span className="font-semibold text-slate-700 dark:text-slate-300">Target Role</span>
            <input
              value={targetRole}
              onChange={(e) => setTargetRole(e.target.value)}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
            />
          </label>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <label className="space-y-1.5 text-xs">
            <span className="font-semibold text-slate-700 dark:text-slate-300">Resume for Grounding</span>
            <select
              value={resumeId}
              onChange={(e) => {
                setResumeTouched(true);
                setResumeId(e.target.value);
              }}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
            >
              <option value="">No resume (general answers only)</option>
              {resumes.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.filename} ({r.extraction_method})
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1.5 text-xs">
            <span className="font-semibold text-slate-700 dark:text-slate-300">Interview Type</span>
            <select
              value={interviewType}
              onChange={(e) => setInterviewType(e.target.value)}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
            >
              <option>Mixed (Technical + HR)</option>
              <option>Technical Round</option>
              <option>HR / Behavioral Round</option>
              <option>Project Deep-Dive</option>
            </select>
          </label>
        </div>

        <div className="grid gap-4 sm:grid-cols-3">
          <label className="space-y-1.5 text-xs">
            <span className="font-semibold text-slate-700 dark:text-slate-300">Experience Level</span>
            <select
              value={experienceLevel}
              onChange={(e) => setExperienceLevel(e.target.value)}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
            >
              <option>Fresher / Entry-Level</option>
              <option>Intern</option>
              <option>Junior (1–2 yrs)</option>
              <option>Mid-Level (3–5 yrs)</option>
            </select>
          </label>
          <label className="space-y-1.5 text-xs">
            <span className="font-semibold text-slate-700 dark:text-slate-300">Default Answer Format</span>
            <select
              value={answerFormat}
              onChange={(e) => setAnswerFormat(e.target.value as AnswerFormat)}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
            >
              {Object.entries(ANSWER_FORMAT_LABELS).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1.5 text-xs">
            <span className="font-semibold text-slate-700 dark:text-slate-300">Recognition Language</span>
            <select
              value={language}
              onChange={(e) => setLanguage(e.target.value as LanguageCode)}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
            >
              {Object.entries(LANGUAGE_LABELS).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        </div>

        <label className="block space-y-1.5 text-xs">
          <span className="font-semibold text-slate-700 dark:text-slate-300">Meeting Audio Source (for your notes)</span>
          <select
            value={audioSourceHint}
            onChange={(e) => setAudioSourceHint(e.target.value)}
            className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
          >
            <option>Google Meet Web (Browser Tab Audio)</option>
            <option>Zoom Desktop (Window / System Audio)</option>
            <option>Zoom Web (Browser Tab Audio — verify in diagnostics)</option>
            <option>Microsoft Teams Web (Tab Audio — untested baseline)</option>
            <option>Microsoft Teams Desktop (System Audio — untested baseline)</option>
            <option>Other Compatible Meeting / Audio Playback</option>
          </select>
        </label>

        {/* Privacy & Consent Disclosure */}
        <div className="rounded-xl border border-indigo-500/25 bg-indigo-500/5 p-4 space-y-3">
          <div className="flex items-center gap-2 text-xs font-semibold text-indigo-700 dark:text-indigo-300">
            <ShieldCheck className="h-4 w-4" />
            Consent & Data Processing Disclosure
          </div>
          <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
            When you click <strong>Connect Audio</strong> on the next screen, only incoming audio from your chosen tab/window/system source is processed.
            Screen video is never transmitted or stored, raw audio is not saved to disk by default, and your microphone is not requested.
            Transcribed speech and resume context are sent to your configured backend AI provider to generate practice answers.
          </p>
          <label className="flex items-start gap-2.5 text-xs cursor-pointer">
            <input
              type="checkbox"
              checked={consent}
              onChange={(e) => setConsent(e.target.checked)}
              className="mt-0.5 h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
            />
            <span className="font-medium text-slate-800 dark:text-slate-100">
              I confirm that all relevant participants consent to audio processing for this mock interview practice session.
            </span>
          </label>
        </div>

        {error && (
          <div className="flex items-start gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-700 dark:text-rose-300">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={starting}
            className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-6 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-indigo-500 disabled:opacity-50"
          >
            <PlayCircle className="h-4 w-4" />
            {starting ? 'Creating Session...' : 'Open Live Interview Dashboard'}
          </button>
        </div>
      </form>
    </div>
  );
}
