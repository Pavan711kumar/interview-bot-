import type { ReactNode } from 'react';
import {
  Activity,
  AudioWaveform,
  FileText,
  History,
  LayoutDashboard,
  LogOut,
  Moon,
  PlayCircle,
  Settings,
  ShieldCheck,
  Sun,
} from 'lucide-react';
import type { AIStatus } from '../types';

export type PageRoute =
  | 'dashboard'
  | 'resumes'
  | 'setup'
  | 'live'
  | 'diagnostics'
  | 'history'
  | 'settings';

interface LayoutProps {
  currentPage: PageRoute;
  onNavigate: (page: PageRoute) => void;
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
  aiStatus: AIStatus | null;
  liveActive?: boolean;
  showSignOut?: boolean;
  onSignOut?: () => void;
  children: ReactNode;
}

const NAV_ITEMS: { id: PageRoute; label: string; icon: typeof LayoutDashboard }[] = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'resumes', label: 'Resume Manager', icon: FileText },
  { id: 'setup', label: 'Interview Setup', icon: PlayCircle },
  { id: 'live', label: 'Live Interview', icon: Activity },
  { id: 'diagnostics', label: 'Audio Diagnostics', icon: AudioWaveform },
  { id: 'history', label: 'History', icon: History },
  { id: 'settings', label: 'Settings', icon: Settings },
];

export function Layout({
  currentPage,
  onNavigate,
  theme,
  onToggleTheme,
  aiStatus,
  liveActive,
  showSignOut,
  onSignOut,
  children,
}: LayoutProps) {
  const aiReady = aiStatus?.configured && aiStatus?.validation_status === 'valid';

  return (
    <div className="flex min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      {/* Sidebar */}
      <aside className="hidden md:flex w-60 shrink-0 flex-col border-r border-slate-200 dark:border-slate-800/90 bg-white dark:bg-slate-950">
        <div className="flex items-center gap-2.5 border-b border-slate-200 dark:border-slate-800/80 px-5 py-4">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500 to-sky-500 text-white shadow-sm">
            <AudioWaveform className="h-5 w-5" />
          </div>
          <div>
            <div className="text-sm font-bold tracking-tight">Interview Co-Pilot</div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400">Practice Assistant</div>
          </div>
        </div>

        <nav className="flex-1 space-y-1 p-3">
          {NAV_ITEMS.map(({ id, label, icon: Icon }) => {
            const active = currentPage === id;
            return (
              <button
                key={id}
                onClick={() => onNavigate(id)}
                className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                  active
                    ? 'bg-indigo-500/12 text-indigo-700 dark:text-indigo-300'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-900 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <Icon className="h-4 w-4" />
                  {label}
                </span>
                {id === 'live' && liveActive && (
                  <span className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse" />
                )}
              </button>
            );
          })}
        </nav>

        <div className="space-y-3 border-t border-slate-200 dark:border-slate-800/80 p-4">
          <button
            onClick={() => onNavigate('settings')}
            className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/70 p-2.5 text-left transition-colors hover:border-indigo-400/50"
          >
            <div className="flex items-center justify-between text-xs font-medium">
              <span className="flex items-center gap-1.5 text-slate-700 dark:text-slate-300">
                <ShieldCheck className="h-3.5 w-3.5 text-indigo-500" />
                AI Backend
              </span>
              <span
                className={`h-2 w-2 rounded-full ${
                  aiReady
                    ? 'bg-emerald-400'
                    : aiStatus?.configured
                    ? 'bg-amber-400'
                    : 'bg-slate-400'
                }`}
              />
            </div>
            <div className="mt-1 truncate text-[11px] text-slate-500 dark:text-slate-400">
              {aiStatus?.configured
                ? `${aiStatus.provider} • ${aiStatus.answer_model || 'default'}`
                : 'Not configured (.env)'}
            </div>
          </button>

          <button
            onClick={onToggleTheme}
            className="flex w-full items-center justify-center gap-2 rounded-lg border border-slate-200 dark:border-slate-800 px-3 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-900"
          >
            {theme === 'dark' ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
            {theme === 'dark' ? 'Light Mode' : 'Dark Mode'}
          </button>

          {showSignOut && onSignOut && (
            <button
              onClick={onSignOut}
              className="flex w-full items-center justify-center gap-2 rounded-lg border border-rose-500/30 px-3 py-1.5 text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-500/10"
            >
              <LogOut className="h-3.5 w-3.5" />
              Sign Out
            </button>
          )}
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex flex-1 flex-col min-w-0">
        {/* Mobile top nav */}
        <header className="flex md:hidden items-center justify-between border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 px-4 py-3">
          <div className="flex items-center gap-2 font-bold text-sm">
            <AudioWaveform className="h-5 w-5 text-indigo-500" />
            Interview Co-Pilot
          </div>
          <div className="flex items-center gap-1 overflow-x-auto">
            {NAV_ITEMS.map(({ id, icon: Icon, label }) => (
              <button
                key={id}
                onClick={() => onNavigate(id)}
                title={label}
                className={`rounded-lg p-2 ${
                  currentPage === id
                    ? 'bg-indigo-500/15 text-indigo-600 dark:text-indigo-300'
                    : 'text-slate-500'
                }`}
              >
                <Icon className="h-4 w-4" />
              </button>
            ))}
            {showSignOut && onSignOut && (
              <button
                onClick={onSignOut}
                title="Sign Out"
                aria-label="Sign Out"
                className="rounded-lg p-2 text-rose-500 hover:bg-rose-500/10"
              >
                <LogOut className="h-4 w-4" />
              </button>
            )}
          </div>
        </header>

        <main className="flex-1 overflow-y-auto p-2.5 sm:p-4 md:p-6">
          {children}
        </main>
      </div>
    </div>
  );
}
