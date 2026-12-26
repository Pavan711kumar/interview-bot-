import { rmsToDbfs } from '../utils/format';

interface AudioLevelMeterProps {
  rms: number;
  peak: number;
  isSilent: boolean;
  connected: boolean;
}

export function AudioLevelMeter({ rms, peak, isSilent, connected }: AudioLevelMeterProps) {
  const pct = Math.min(100, Math.round(rms * 380));
  const peakPct = Math.min(100, Math.round(peak * 140));
  const dbfs = rmsToDbfs(rms);

  const barColor =
    pct > 80
      ? 'from-emerald-400 via-amber-400 to-rose-500'
      : pct > 45
      ? 'from-indigo-500 via-sky-400 to-emerald-400'
      : 'from-indigo-500 to-sky-400';

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between text-xs">
        <span className="text-slate-500 dark:text-slate-400 font-medium">
          Input Level {!connected ? '(Idle)' : isSilent ? '(Silence detected)' : '(Signal active)'}
        </span>
        <span className="font-mono text-slate-600 dark:text-slate-300">
          {connected ? `${dbfs.toFixed(1)} dBFS` : '—'}
        </span>
      </div>
      <div className="relative h-2.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
        <div
          className={`h-full rounded-full bg-gradient-to-r ${barColor} transition-all duration-75`}
          style={{ width: connected ? `${pct}%` : '0%' }}
        />
        {connected && peakPct > 3 && (
          <div
            className="absolute top-0 bottom-0 w-0.5 bg-white/80 dark:bg-white transition-all duration-100"
            style={{ left: `${peakPct}%` }}
          />
        )}
      </div>
    </div>
  );
}
