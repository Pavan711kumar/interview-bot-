import { useCallback, useEffect, useState } from 'react';
import { Layout, type PageRoute } from './components/Layout';
import { useTheme } from './hooks/useTheme';
import { AudioDiagnosticsPage } from './pages/AudioDiagnosticsPage';
import { DashboardPage } from './pages/DashboardPage';
import { HistoryPage } from './pages/HistoryPage';
import { InterviewSetupPage } from './pages/InterviewSetupPage';
import { LiveInterviewPage } from './pages/LiveInterviewPage';
import { ResumeManagerPage } from './pages/ResumeManagerPage';
import { SettingsPage } from './pages/SettingsPage';
import { api } from './services/api';
import type { AIStatus, InterviewSession, ResumeItem, StudentProfile } from './types';

export function App() {
  const { theme, toggleTheme } = useTheme();
  const [page, setPage] = useState<PageRoute>('dashboard');
  const [profiles, setProfiles] = useState<StudentProfile[]>([]);
  const [activeProfile, setActiveProfile] = useState<StudentProfile | null>(null);
  const [resumes, setResumes] = useState<ResumeItem[]>([]);
  const [sessions, setSessions] = useState<InterviewSession[]>([]);
  const [aiStatus, setAiStatus] = useState<AIStatus | null>(null);
  const [activeSession, setActiveSession] = useState<InterviewSession | null>(null);
  const [activeResume, setActiveResume] = useState<ResumeItem | null>(null);
  const [historySessionId, setHistorySessionId] = useState<string | null>(null);
  const [liveActive, setLiveActive] = useState(false);

  const loadProfiles = useCallback(async () => {
    try {
      const list = await api.listProfiles();
      setProfiles(list);
      setActiveProfile((prev) => prev || list[0] || null);
    } catch {
      // backend might be starting up
    }
  }, []);

  const loadResumes = useCallback(async () => {
    try {
      const list = await api.listResumes();
      setResumes(list);
    } catch {
      // ignore
    }
  }, []);

  const loadSessions = useCallback(async () => {
    try {
      const list = await api.listSessions();
      setSessions(list);
    } catch {
      // ignore
    }
  }, []);

  const loadAIStatus = useCallback(async () => {
    try {
      const st = await api.getAIStatus();
      setAiStatus(st);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    void loadProfiles();
    void loadResumes();
    void loadSessions();
    void loadAIStatus();
  }, [loadProfiles, loadResumes, loadSessions, loadAIStatus]);

  const handleSessionStarted = (session: InterviewSession, resume: ResumeItem | null) => {
    setActiveSession(session);
    setActiveResume(resume);
    void loadSessions();
    setPage('live');
  };

  const handleSessionStopped = (sessionId: string) => {
    setLiveActive(false);
    setActiveSession(null);
    setHistorySessionId(sessionId);
    void loadSessions();
    setPage('history');
  };

  const handleOpenSession = (sessionId: string) => {
    setHistorySessionId(sessionId);
    setPage('history');
  };

  return (
    <Layout
      currentPage={page}
      onNavigate={setPage}
      theme={theme}
      onToggleTheme={toggleTheme}
      aiStatus={aiStatus}
      liveActive={liveActive}
    >
      {page === 'dashboard' && (
        <DashboardPage
          profiles={profiles}
          activeProfile={activeProfile}
          onSelectProfile={setActiveProfile}
          onProfileCreated={(p) => {
            setProfiles((prev) => [p, ...prev]);
            setActiveProfile(p);
          }}
          resumes={resumes}
          sessions={sessions}
          onNavigate={setPage}
          onOpenSession={handleOpenSession}
        />
      )}
      {page === 'resumes' && (
        <ResumeManagerPage
          resumes={resumes}
          activeProfile={activeProfile}
          onResumesChange={loadResumes}
        />
      )}
      {page === 'setup' && (
        <InterviewSetupPage
          activeProfile={activeProfile}
          resumes={resumes}
          onSessionStarted={handleSessionStarted}
        />
      )}
      {page === 'live' && (
        <LiveInterviewPage
          session={activeSession}
          resume={activeResume}
          aiStatus={aiStatus}
          onGoToSetup={() => setPage('setup')}
          onSessionStopped={handleSessionStopped}
          onLiveStateChange={setLiveActive}
        />
      )}
      {page === 'diagnostics' && <AudioDiagnosticsPage />}
      {page === 'history' && (
        <HistoryPage
          sessions={sessions}
          initialSessionId={historySessionId}
          onSessionsChange={loadSessions}
        />
      )}
      {page === 'settings' && (
        <SettingsPage
          aiStatus={aiStatus}
          onRefreshAIStatus={loadAIStatus}
          theme={theme}
          onToggleTheme={toggleTheme}
          onDataCleared={async () => {
            setActiveProfile(null);
            setActiveSession(null);
            setActiveResume(null);
            await Promise.all([loadProfiles(), loadResumes(), loadSessions()]);
          }}
        />
      )}
    </Layout>
  );
}
export default App;
