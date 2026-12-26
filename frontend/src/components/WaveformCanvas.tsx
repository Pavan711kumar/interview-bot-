import { useEffect, useRef } from 'react';

interface WaveformCanvasProps {
  analyser: AnalyserNode | null;
  active: boolean;
  height?: number;
}

export function WaveformCanvas({ analyser, active, height = 72 }: WaveformCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    const buffer = analyser ? new Uint8Array(analyser.fftSize) : new Uint8Array(256);

    const draw = () => {
      const dpr = window.devicePixelRatio || 1;
      const rect = canvas.getBoundingClientRect();
      if (canvas.width !== Math.round(rect.width * dpr) || canvas.height !== Math.round(height * dpr)) {
        canvas.width = Math.round(rect.width * dpr);
        canvas.height = Math.round(height * dpr);
      }

      const w = canvas.width;
      const h = canvas.height;
      ctx.clearRect(0, 0, w, h);

      // Center baseline
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
      ctx.lineWidth = Math.max(1, dpr);
      ctx.beginPath();
      ctx.moveTo(0, h / 2);
      ctx.lineTo(w, h / 2);
      ctx.stroke();

      if (active && analyser) {
        analyser.getByteTimeDomainData(buffer);
        const grad = ctx.createLinearGradient(0, 0, w, 0);
        grad.addColorStop(0, '#6366f1');
        grad.addColorStop(0.5, '#38bdf8');
        grad.addColorStop(1, '#10b981');
        ctx.strokeStyle = grad;
        ctx.lineWidth = 2 * dpr;
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';

        ctx.beginPath();
        const sliceWidth = w / buffer.length;
        let x = 0;
        for (let i = 0; i < buffer.length; i++) {
          const v = (buffer[i] - 128) / 128.0;
          const y = h / 2 + v * (h * 0.42);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
          x += sliceWidth;
        }
        ctx.stroke();
      }

      rafId = requestAnimationFrame(draw);
    };

    rafId = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(rafId);
  }, [analyser, active, height]);

  return (
    <div className="w-full overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-100/70 dark:bg-slate-900/70 px-2 py-1">
      <canvas ref={canvasRef} style={{ height: `${height}px` }} className="w-full block" />
    </div>
  );
}
