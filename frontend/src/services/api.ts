import type {
  AIStatus,
  AnswerFormat,
  InterviewSession,
  InterviewSessionDetail,
  LanguageCode,
  ResumeItem,
  ResumeStructuredData,
  StudentProfile,
} from '../types';

const API_BASE = (import.meta.env.VITE_API_BASE_URL || '').trim().replace(/\/+$/, '');

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: {
      ...(init?.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
      ...(init?.headers || {}),
    },
  });

  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    try {
      const data = await res.json();
      if (data?.detail) message = typeof data.detail === 'string' ? data.detail : JSON.stringify(data.detail);
      else if (data?.message) message = data.message;
    } catch {
      const txt = await res.text().catch(() => '');
      if (txt) message = txt.slice(0, 240);
    }
    throw new Error(message);
  }

  if (res.status === 204) {
    return undefined as T;
  }
  return res.json() as Promise<T>;
}

export const api = {
  health: () => request<{
    status: string;
    database: string;
    ai_provider: string;
    ai_configured: boolean;
    ai_answer_model: string;
    ai_transcription_model: string;
  }>('/api/health'),

  getAIStatus: () => request<AIStatus>('/api/settings/ai-status'),
  deleteAllData: () => request<{ status: string; message: string }>('/api/settings/all-data?confirm=DELETE_ALL', { method: 'DELETE' }),

  // Profiles
  listProfiles: () => request<StudentProfile[]>('/api/profiles'),
  createProfile: (body: {
    name: string;
    email?: string | null;
    target_role: string;
    experience_level: string;
    default_answer_format: AnswerFormat;
    default_language: LanguageCode;
  }) => request<StudentProfile>('/api/profiles', { method: 'POST', body: JSON.stringify(body) }),
  updateProfile: (id: string, body: Partial<StudentProfile>) =>
    request<StudentProfile>(`/api/profiles/${id}`, { method: 'PUT', body: JSON.stringify(body) }),
  deleteProfile: (id: string) => request<void>(`/api/profiles/${id}`, { method: 'DELETE' }),

  // Resumes
  listResumes: (profileId?: string) =>
    request<ResumeItem[]>(profileId ? `/api/resumes?profile_id=${encodeURIComponent(profileId)}` : '/api/resumes'),
  getResume: (id: string) => request<ResumeItem>(`/api/resumes/${id}`),
  uploadResume: (file: File, profileId?: string | null) => {
    const fd = new FormData();
    fd.append('file', file);
    if (profileId) fd.append('profile_id', profileId);
    return request<ResumeItem>('/api/resumes/upload', { method: 'POST', body: fd });
  },
  updateResume: (id: string, structured_data: ResumeStructuredData) =>
    request<ResumeItem>(`/api/resumes/${id}`, { method: 'PUT', body: JSON.stringify({ structured_data }) }),
  deleteResume: (id: string) => request<void>(`/api/resumes/${id}`, { method: 'DELETE' }),

  // Sessions
  listSessions: (profileId?: string) =>
    request<InterviewSession[]>(profileId ? `/api/sessions?profile_id=${encodeURIComponent(profileId)}` : '/api/sessions'),
  getSession: (id: string) => request<InterviewSessionDetail>(`/api/sessions/${id}`),
  createSession: (body: {
    profile_id?: string | null;
    resume_id?: string | null;
    title: string;
    target_role: string;
    interview_type: string;
    experience_level: string;
    answer_format: AnswerFormat;
    language: LanguageCode;
    audio_source_hint: string;
    consent_confirmed: boolean;
  }) => request<InterviewSession>('/api/sessions', { method: 'POST', body: JSON.stringify(body) }),
  stopSession: (id: string) => request<InterviewSessionDetail>(`/api/sessions/${id}/stop`, { method: 'POST' }),
  deleteSession: (id: string) => request<void>(`/api/sessions/${id}`, { method: 'DELETE' }),

  // Direct Q&A fallback
  detectQuestion: (body: {
    text: string;
    recent_transcript?: string[];
    previous_questions?: string[];
    use_ai?: boolean;
  }) => request('/api/questions/detect', { method: 'POST', body: JSON.stringify(body) }),

  generateAnswer: (body: {
    session_id?: string | null;
    resume_id?: string | null;
    question: string;
    answer_format: AnswerFormat;
    target_role: string;
    experience_level: string;
    previous_questions?: string[];
    conversation_context?: string;
    source?: string;
  }) =>
    request<{
      question: string;
      answer: string;
      answer_format: AnswerFormat;
      relevant_resume_points: string[];
      keywords: string[];
      model_used: string;
      provider: string;
      latency_ms: number;
      ai_generated_notice: string;
    }>('/api/answers/generate', { method: 'POST', body: JSON.stringify(body) }),
};

export function buildWsUrl(sessionId: string, token: string): string {
  const explicitBase = (import.meta.env.VITE_WS_BASE_URL as string | undefined)?.trim();
  const base = explicitBase
    ? explicitBase.replace(/\/+$/, '')
    : API_BASE
    ? API_BASE.replace(/^http:\/\//i, 'ws://').replace(/^https:\/\//i, 'wss://')
    : `${window.location.protocol === 'https:' ? 'wss:' : 'ws:'}//${window.location.host}`;
  return `${base}/ws/interview/${encodeURIComponent(sessionId)}?token=${encodeURIComponent(token)}`;
}
