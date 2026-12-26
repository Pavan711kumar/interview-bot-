import type { ReactNode } from 'react';

function renderInline(text: string): ReactNode[] {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**')) {
      return (
        <strong key={idx} className="font-semibold text-indigo-700 dark:text-indigo-300">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith('`') && part.endsWith('`')) {
      return (
        <code
          key={idx}
          className="rounded bg-slate-200/80 dark:bg-slate-800 px-1.5 py-0.5 font-mono text-[0.85em] text-slate-800 dark:text-sky-300"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    return <span key={idx}>{part}</span>;
  });
}

export function RichAnswerText({ text }: { text: string }) {
  if (!text) return null;
  const blocks = text.split(/(```[\s\S]*?```)/g);

  return (
    <div className="space-y-2.5 text-[15px] leading-relaxed text-slate-800 dark:text-slate-100">
      {blocks.map((block, bIdx) => {
        if (block.startsWith('```') && block.endsWith('```')) {
          const inner = block.slice(3, -3).replace(/^[a-zA-Z0-9_+-]*\n/, '');
          return (
            <pre
              key={bIdx}
              className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-900 text-slate-100 p-3 font-mono text-xs leading-relaxed"
            >
              <code>{inner}</code>
            </pre>
          );
        }

        const lines = block.split('\n');
        return (
          <div key={bIdx} className="space-y-1.5">
            {lines.map((line, lIdx) => {
              const trimmed = line.trim();
              if (!trimmed) return null;
              if (/^#{1,3}\s+/.test(trimmed)) {
                return (
                  <h4 key={lIdx} className="pt-1 text-sm font-semibold text-slate-900 dark:text-white">
                    {renderInline(trimmed.replace(/^#{1,3}\s+/, ''))}
                  </h4>
                );
              }
              if (/^[-•*]\s+/.test(trimmed)) {
                return (
                  <div key={lIdx} className="flex items-start gap-2.5 pl-1">
                    <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-indigo-500" />
                    <p>{renderInline(trimmed.replace(/^[-•*]\s+/, ''))}</p>
                  </div>
                );
              }
              return <p key={lIdx}>{renderInline(trimmed)}</p>;
            })}
          </div>
        );
      })}
    </div>
  );
}
