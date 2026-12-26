export type AnswerFormat = 'quick' | 'detailed' | 'hr' | 'technical' | 'project' | 'star';
export type LanguageCode = 'en' | 'en-IN' | 'en-US' | 'en-GB';

export type LiveStatus =
  | 'waiting_permission'
  | 'audio_connected'
  | 'listening'
  | 'speech_detected'
  | 'question_detected'
  | 'generating_answer'
  | 'answer_ready'
  | 'paused'
  | 'connection_lost'
  | 'error'
  | 'session_ended';

export interface StudentProfile {
  id: string;
  name: string;
  email: string | null;
  target_role: string;
  experience_level: string;
  default_answer_format: AnswerFormat;
  default_language: LanguageCode;
  created_at: string;
  updated_at: string;
}

export interface ResumeProject {
  title: string;
  details: string[];
  technologies: string[];
}

export interface ResumeStructuredData {
  name: string;
  email: string;
  phone: string;
  summary: string;
  education: string[];
  technical_skills: string[];
  programming_languages: string[];
  frameworks: string[];
  tools: string[];
  projects: ResumeProject[];
  internships: string[];
  work_experience: string[];
  certifications: string[];
  achievements: string[];
}

export interface ResumeItem {
  id: string;
  profile_id: string | null;
  filename: string;
  file_type: string;
  file_size_bytes: number;
  raw_text: string;
  structured_data: ResumeStructuredData;
  extraction_method: string;
  extraction_warnings: string[];
  created_at: string;
  updated_at: string;
}

export interface TranscriptSegment {
  id: string;
  session_id?: string;
  text: string;
  is_final: boolean;
  timestamp_ms: number;
  duration_ms?: number;
  language?: string;
  stt_latency_ms?: number | null;
  model_used?: string;
  created_at?: string;
}

export interface QuestionAnswerItem {
  id: string;
  session_id?: string;
  question_text: string;
  question_type: string;
  detection_method: string;
  confidence: number;
  is_follow_up: boolean;
  source: string;
  answer_text: string;
  answer_format: AnswerFormat;
  relevant_resume_points: string[];
  keywords: string[];
  model_used?: string;
  detection_latency_ms?: number | null;
  first_token_latency_ms?: number | null;
  total_latency_ms?: number | null;
  status: 'pending' | 'generating' | 'ready' | 'error' | 'cancelled';
  error_message?: string | null;
  created_at?: string;
}

export interface SessionSummaryData {
  total_questions?: number;
  total_transcript_segments?: number;
  topics_covered?: Record<string, number>;
  follow_up_questions?: number;
  avg_stt_latency_ms?: number | null;
  avg_first_token_latency_ms?: number | null;
  avg_answer_total_latency_ms?: number | null;
  recommendations?: string[];
  evaluation_scope_note?: string;
}

export interface InterviewSession {
  id: string;
  profile_id: string | null;
  resume_id: string | null;
  title: string;
  target_role: string;
  interview_type: string;
  experience_level: string;
  answer_format: AnswerFormat;
  language: LanguageCode;
  audio_source_hint: string;
  consent_confirmed: boolean;
  status: string;
  started_at: string;
  ended_at: string | null;
  duration_seconds: number;
  summary_data: SessionSummaryData;
  created_at: string;
  ws_token?: string;
}

export interface InterviewSessionDetail extends InterviewSession {
  transcripts: TranscriptSegment[];
  qa_items: QuestionAnswerItem[];
}

export interface AuthStatus {
  auth_required: boolean;
  auth_configured: boolean;
  authenticated: boolean;
}

export interface AIStatus {
  provider: string;
  configured: boolean;
  key_masked: string;
  answer_model: string;
  transcription_model: string;
  supports_native_stt: boolean;
  stt_mode: string;
  stt_notes: string;
  validation_status: string;
  validation_message: string;
  available_models_sample: string[];
}

export interface AudioTrackDiagnostics {
  label: string;
  id: string;
  readyState: string;
  enabled: boolean;
  muted: boolean;
  sampleRate?: number;
  channelCount?: number;
  echoCancellation?: boolean;
  noiseSuppression?: boolean;
  autoGainControl?: boolean;
  displaySurface?: string;
}
