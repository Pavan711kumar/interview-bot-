import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { AuthGate } from './components/AuthGate';
import { Layout, type PageRoute } from './components/Layout';
import { useTheme } from './hooks/useTheme';
import { AudioDiagnosticsPage } from './pages/AudioDiagnosticsPage';
import { DashboardPage } from './pages/DashboardPage';
import { HistoryPage } from './pages/HistoryPage';
import { InterviewSetupPage } from './pages/InterviewSetupPage';
import { LiveInterviewPage } from './pages/LiveInterviewPage';
import { ResumeManagerPage } from './pages/ResumeManagerPage';
import { SettingsPage } from './pages/SettingsPage';
import { api, clearAuthToken, setUnauthorizedHandler } from './services/api';
import type { AIStatus, AuthStatus, InterviewSession, ResumeItem, StudentProfile } from './types';

export function App() {
  const { theme, toggleTheme } = useTheme();
  const [page, setPage] = useState<PageRoute>('dashboard');
  const [authState, setAuthState] = useState<AuthStatus | null>(null);
  const [authReachError, setAuthReachError] = useState<string | null>(null);
  const [checkingAuth, setCheckingAuth] = useState(false);

  const [profiles, setProfiles] = useState<StudentProfile[]>([]);
  const [activeProfile, setActiveProfile] = useState<StudentProfile | null>(null);
  const [resumes, setResumes] = useState<ResumeItem[]>([]);
  const [sessions, setSessions] = useState<InterviewSession[]>([]);
  const [aiStatus, setAiStatus] = useState<AIStatus | null>(null);
  const [activeSession, setActiveSession] = useState<InterviewSession | null>(null);
  const [activeResume, setActiveResume] = useState<ResumeItem | null>(null);
  const [historySessionId, setHistorySessionId] = useState<string | null>(null);
  const [liveActive, setLiveActive] = useState(false);

  const clearProtectedState = useCallback(() => {
    setProfiles([]);
    setActiveProfile(null);
    setResumes([]);
    setSessions([]);
    setAiStatus(null);
    setActiveSession(null);
    setActiveResume(null);
    setHistorySessionId(null);
    setLiveActive(false);
  }, []);

  const handleUnauthorized = useCallback(() => {
    clearAuthToken();
    clearProtectedState();
    setAuthState((prev) => ({
      auth_required: true,
      auth_configured: prev?.auth_configured ?? true,
      authenticated: false,
    }));
  }, [clearProtectedState]);

  const checkAuth = useCallback(async () => {
    setCheckingAuth(true);
    setAuthReachError(null);
    try {
      const st = await api.authStatus();
      setAuthState(st);
      if (st.auth_required && !st.authenticated) {
        clearAuthToken();
        clearProtectedState();
      }
    } catch (err) {
      setAuthReachError(
        err instanceof Error ? err.message : 'Unable to reach backend authentication service.'
      );
      setAuthState(null);
    } finally {
      setCheckingAuth(false);
    }
  }, [clearProtectedState]);

  useEffect(() => {
    setUnauthorizedHandler(handleUnauthorized);
    void checkAuth();
    return () => setUnauthorizedHandler(null);
  }, [checkAuth, handleUnauthorized]);

  const maybeRecheckOn503 = useCallback(
    (err: unknown) => {
      const msg = err instanceof Error ? err.message : '';
      if (msg.includes('(503)') || msg.toLowerCase().includes('not configured')) {
        void checkAuth();
      }
    },
    [checkAuth]
  );

  const loadProfiles = useCallback(async () => {
    try {
      const list = await api.listProfiles();
      setProfiles(list);
      setActiveProfile((prev) => prev || list[0] || null);
    } catch (err) {
      maybeRecheckOn503(err);
    }
  }, [maybeRecheckOn503]);

  const loadResumes = useCallback(async () => {
    try {
      const list = await api.listResumes();
      setResumes(list);
    } catch (err) {
      maybeRecheckOn503(err);
    }
  }, [maybeRecheckOn503]);

  const loadSessions = useCallback(async () => {
    try {
      const list = await api.listSessions();
      setSessions(list);
    } catch (err) {
      maybeRecheckOn503(err);
    }
  }, [maybeRecheckOn503]);

  const loadAIStatus = useCallback(async () => {
    try {
      const st = await api.getAIStatus();
      setAiStatus(st);
    } catch (err) {
      maybeRecheckOn503(err);
    }
  }, [maybeRecheckOn503]);

  const canLoadData = !!authState && (!authState.auth_required || authState.authenticated);

  useEffect(() => {
    if (!canLoadData) return;
    void loadProfiles();
    void loadResumes();
    void loadSessions();
    void loadAIStatus();
  }, [canLoadData, loadProfiles, loadResumes, loadSessions, loadAIStatus]);

  const handleSignOut = () => {
    // Clear local session state immediately so slow/offline backend cannot leave UI unlocked
    const logoutPromise = api.logout().catch(() => undefined);
    clearAuthToken();
    clearProtectedState();
    setAuthState((prev) => ({
      auth_required: prev?.auth_required ?? true,
      auth_configured: prev?.auth_configured ?? true,
      authenticated: false,
    }));
    void logoutPromise;
  };

  if (authReachError) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 dark:bg-slate-950 p-4 text-slate-900 dark:text-slate-100">
        <div className="w-full max-w-md space-y-4 rounded-2xl border border-amber-500/30 bg-white dark:bg-slate-900 p-6 text-center shadow-lg">
          <AlertTriangle className="mx-auto h-8 w-8 text-amber-500" />
          <h1 className="text-lg font-bold">Connecting to Backend…</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Could not check authentication status yet ({authReachError}). If the backend is on Render Free, cold starts take ~30–60 seconds.
          </p>
          <button
            onClick={() => void checkAuth()}
            disabled={checkingAuth}
            className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
          >
            <RefreshCw className={`h-4 w-4 ${checkingAuth ? 'animate-spin' : ''}`} />
            {checkingAuth ? 'Checking…' : 'Retry Connection'}
          </button>
        </div>
      </div>
    );
  }

  if (!authState) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 dark:bg-slate-950 text-sm text-slate-500">
        Checking session status…
      </div>
    );
  }

  if (authState.auth_required && !authState.authenticated) {
    return (
      <AuthGate
        authConfigured={authState.auth_configured}
        onAuthenticated={() => {
          setAuthState({ auth_required: true, auth_configured: true, authenticated: true });
        }}
      />
    );
  }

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
      showSignOut={authState.auth_required}
      onSignOut={handleSignOut}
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
          authRequired={authState.auth_required}
          onUnauthorized={handleUnauthorized}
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
