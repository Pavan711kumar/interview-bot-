import { useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FileText,
  Save,
  Trash2,
  Upload,
} from 'lucide-react';
import { api } from '../services/api';
import type { ResumeItem, ResumeStructuredData, StudentProfile } from '../types';
import { formatDate, formatFileSize } from '../utils/format';
import { EmptyState } from '../components/EmptyState';

interface ResumeManagerPageProps {
  resumes: ResumeItem[];
  activeProfile: StudentProfile | null;
  onResumesChange: () => Promise<void>;
}

function listToText(items: string[] | undefined): string {
  return (items || []).join(', ');
}

function textToList(raw: string): string[] {
  return raw
    .split(/[\n,]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function linesToList(raw: string): string[] {
  return raw
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean);
}

export function ResumeManagerPage({
  resumes,
  activeProfile,
  onResumesChange,
}: ResumeManagerPageProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(resumes[0]?.id || null);
  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [draft, setDraft] = useState<ResumeStructuredData | null>(
    resumes[0]?.structured_data || null
  );

  const selectedResume = resumes.find((r) => r.id === selectedId) || resumes[0] || null;

  const selectResume = (item: ResumeItem) => {
    setSelectedId(item.id);
    setDraft(structuredClone(item.structured_data));
    setError(null);
    setNotice(null);
  };

  const handleUpload = async (file: File | null | undefined) => {
    if (!file) return;
    setError(null);
    setNotice(null);
    setUploading(true);
    try {
      const created = await api.uploadResume(file, activeProfile?.id || null);
      await onResumesChange();
      setSelectedId(created.id);
      setDraft(structuredClone(created.structured_data));
      setNotice(`Uploaded and extracted "${created.filename}" (${created.extraction_method}).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setUploading(false);
    }
  };

  const handleSave = async () => {
    if (!selectedResume || !draft) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      await api.updateResume(selectedResume.id, draft);
      await onResumesChange();
      setNotice('Saved verified resume details. These will ground answers in your interviews.');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    setError(null);
    setNotice(null);
    try {
      await api.deleteResume(id);
      await onResumesChange();
      if (selectedId === id) {
        setSelectedId(null);
        setDraft(null);
      }
      setNotice('Resume deleted.');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const currentDraft = draft || selectedResume?.structured_data || null;

  const updateField = <K extends keyof ResumeStructuredData>(key: K, value: ResumeStructuredData[K]) => {
    if (!currentDraft) return;
    setDraft({ ...currentDraft, [key]: value });
  };

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight flex items-center gap-2.5">
          <FileText className="h-6 w-6 text-indigo-500" />
          Resume Manager
        </h1>
        <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
          Upload a PDF, DOCX, or TXT resume. Review and edit the extracted facts so AI answers never fabricate experience.
        </p>
      </div>

      {/* Upload Dropzone */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          void handleUpload(e.dataTransfer.files?.[0]);
        }}
        className={`flex flex-col items-center justify-center rounded-2xl border-2 border-dashed p-8 text-center transition-colors ${
          dragging
            ? 'border-indigo-500 bg-indigo-500/10'
            : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900'
        }`}
      >
        <input
          ref={fileInputRef}
          type="file"
          accept=".pdf,.docx,.txt"
          className="hidden"
          onChange={(e) => void handleUpload(e.target.files?.[0])}
        />
        <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-xl bg-indigo-500/10 text-indigo-500">
          <Upload className="h-6 w-6" />
        </div>
        <h3 className="text-sm font-semibold">
          {uploading ? 'Extracting resume contents...' : 'Drag and drop your resume here'}
        </h3>
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
          Supports text-based PDF, DOCX, and TXT up to 5 MB. Scanned image PDFs are detected and rejected.
        </p>
        <button
          type="button"
          disabled={uploading}
          onClick={() => fileInputRef.current?.click()}
          className="mt-4 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
        >
          {uploading ? 'Processing...' : 'Choose File'}
        </button>
      </div>

      {error && (
        <div className="flex items-start gap-2.5 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-700 dark:text-rose-300">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}
      {notice && (
        <div className="flex items-start gap-2.5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-700 dark:text-emerald-300">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {/* List + Editor */}
      {resumes.length === 0 ? (
        <EmptyState
          icon={<FileText className="h-6 w-6" />}
          title="No resumes uploaded yet"
          description="Upload your resume above to automatically extract your skills, education, projects, internships, and achievements."
        />
      ) : (
        <div className="grid gap-6 lg:grid-cols-3">
          {/* Uploaded Resumes List */}
          <div className="space-y-2.5">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Saved Resumes ({resumes.length})
            </h3>
            {resumes.map((r) => {
              const active = selectedResume?.id === r.id;
              return (
                <div
                  key={r.id}
                  onClick={() => selectResume(r)}
                  className={`cursor-pointer rounded-xl border p-3.5 transition-colors ${
                    active
                      ? 'border-indigo-500 bg-indigo-500/10'
                      : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-slate-300 dark:hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="truncate text-sm font-semibold">{r.filename}</div>
                      <div className="mt-0.5 text-[11px] text-slate-500">
                        {r.file_type.toUpperCase()} • {formatFileSize(r.file_size_bytes)} • {formatDate(r.updated_at)}
                      </div>
                      <div className="mt-1 inline-flex rounded bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 text-[10px] font-mono text-slate-600 dark:text-slate-300">
                        {r.extraction_method}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleDelete(r.id);
                      }}
                      title="Delete resume"
                      className="rounded p-1.5 text-slate-400 hover:bg-rose-500/15 hover:text-rose-500"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Editable Extracted Fields */}
          {selectedResume && currentDraft && (
            <div className="lg:col-span-2 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-3">
                <div>
                  <h3 className="text-base font-semibold">Extracted Details (Editable)</h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Review every section carefully — answers only reference what is confirmed here.
                  </p>
                </div>
                <button
                  onClick={handleSave}
                  disabled={saving}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
                >
                  <Save className="h-3.5 w-3.5" />
                  {saving ? 'Saving...' : 'Save Changes'}
                </button>
              </div>

              {selectedResume.extraction_warnings?.length > 0 && (
                <div className="rounded-lg border border-amber-500/25 bg-amber-500/10 p-3 text-xs text-amber-700 dark:text-amber-300 space-y-1">
                  {selectedResume.extraction_warnings.map((w, i) => (
                    <p key={i}>• {w}</p>
                  ))}
                </div>
              )}

              <div className="grid gap-4 sm:grid-cols-2">
                <label className="space-y-1 text-xs">
                  <span className="font-medium text-slate-600 dark:text-slate-300">Student Name</span>
                  <input
                    value={currentDraft.name || ''}
                    onChange={(e) => updateField('name', e.target.value)}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
                  />
                </label>
                <label className="space-y-1 text-xs">
                  <span className="font-medium text-slate-600 dark:text-slate-300">Email</span>
                  <input
                    value={currentDraft.email || ''}
                    onChange={(e) => updateField('email', e.target.value)}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
                  />
                </label>
              </div>

              <label className="block space-y-1 text-xs">
                <span className="font-medium text-slate-600 dark:text-slate-300">Summary / Objective</span>
                <textarea
                  rows={2}
                  value={currentDraft.summary || ''}
                  onChange={(e) => updateField('summary', e.target.value)}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs focus:border-indigo-500 focus:outline-none"
                />
              </label>

              <div className="grid gap-4 sm:grid-cols-2">
                <label className="space-y-1 text-xs">
                  <span className="font-medium text-slate-600 dark:text-slate-300">Programming Languages (comma-separated)</span>
                  <input
                    value={listToText(currentDraft.programming_languages)}
                    onChange={(e) => updateField('programming_languages', textToList(e.target.value))}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs focus:border-indigo-500 focus:outline-none"
                  />
                </label>
                <label className="space-y-1 text-xs">
                  <span className="font-medium text-slate-600 dark:text-slate-300">Frameworks (comma-separated)</span>
                  <input
                    value={listToText(currentDraft.frameworks)}
                    onChange={(e) => updateField('frameworks', textToList(e.target.value))}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs focus:border-indigo-500 focus:outline-none"
                  />
                </label>
              </div>

              <label className="block space-y-1 text-xs">
                <span className="font-medium text-slate-600 dark:text-slate-300">Technical Skills (comma-separated)</span>
                <textarea
                  rows={2}
                  value={listToText(currentDraft.technical_skills)}
                  onChange={(e) => updateField('technical_skills', textToList(e.target.value))}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs focus:border-indigo-500 focus:outline-none"
                />
              </label>

              <label className="block space-y-1 text-xs">
                <span className="font-medium text-slate-600 dark:text-slate-300">Education (one per line)</span>
                <textarea
                  rows={2}
                  value={(currentDraft.education || []).join('\n')}
                  onChange={(e) => updateField('education', linesToList(e.target.value))}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs focus:border-indigo-500 focus:outline-none"
                />
              </label>

              <div className="space-y-2 text-xs">
                <span className="font-medium text-slate-600 dark:text-slate-300">
                  Extracted Projects ({currentDraft.projects?.length || 0})
                </span>
                {(currentDraft.projects || []).length > 0 ? (
                  <div className="space-y-2">
                    {currentDraft.projects.map((p, idx) => (
                      <div
                        key={idx}
                        className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-3 space-y-1"
                      >
                        <div className="font-semibold text-sm text-slate-800 dark:text-slate-100">{p.title}</div>
                        {p.technologies?.length > 0 && (
                          <div className="flex flex-wrap gap-1">
                            {p.technologies.map((t, ti) => (
                              <span key={ti} className="rounded bg-indigo-500/15 px-1.5 py-0.5 text-[10px] font-medium text-indigo-700 dark:text-indigo-300">
                                {t}
                              </span>
                            ))}
                          </div>
                        )}
                        {p.details?.length > 0 && (
                          <ul className="list-disc pl-4 text-xs text-slate-600 dark:text-slate-300 space-y-0.5">
                            {p.details.map((d, di) => (
                              <li key={di}>{d}</li>
                            ))}
                          </ul>
                        )}
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-slate-500">No project section detected in this resume.</p>
                )}
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <label className="space-y-1 text-xs">
                  <span className="font-medium text-slate-600 dark:text-slate-300">Internships (one per line)</span>
                  <textarea
                    rows={3}
                    value={(currentDraft.internships || []).join('\n')}
                    onChange={(e) => updateField('internships', linesToList(e.target.value))}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs focus:border-indigo-500 focus:outline-none"
                  />
                </label>
                <label className="space-y-1 text-xs">
                  <span className="font-medium text-slate-600 dark:text-slate-300">Work Experience (one per line)</span>
                  <textarea
                    rows={3}
                    value={(currentDraft.work_experience || []).join('\n')}
                    onChange={(e) => updateField('work_experience', linesToList(e.target.value))}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs focus:border-indigo-500 focus:outline-none"
                  />
                </label>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <label className="space-y-1 text-xs">
                  <span className="font-medium text-slate-600 dark:text-slate-300">Certifications (one per line)</span>
                  <textarea
                    rows={2}
                    value={(currentDraft.certifications || []).join('\n')}
                    onChange={(e) => updateField('certifications', linesToList(e.target.value))}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs focus:border-indigo-500 focus:outline-none"
                  />
                </label>
                <label className="space-y-1 text-xs">
                  <span className="font-medium text-slate-600 dark:text-slate-300">Achievements (one per line)</span>
                  <textarea
                    rows={2}
                    value={(currentDraft.achievements || []).join('\n')}
                    onChange={(e) => updateField('achievements', linesToList(e.target.value))}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs focus:border-indigo-500 focus:outline-none"
                  />
                </label>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
