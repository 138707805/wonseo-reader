'use client';
import { Fragment } from 'react';

/** AI text with **bold** and clickable page citations like [p.12] or [#2 p.12]. */
/** label: how a citation reads on screen (the AI writes file pages as p.N); by default as written. */
export function Rich({ text, onCite, label }: { text: string; onCite: (page: number, book?: number) => void; label?: (page: number, book?: number) => string }) {
  const parts = text.split(/(\*\*[^*]+\*\*|\[(?:#\d+ )?p\.\s?\d+\])/g);
  return (
    <div className="rich">
      {parts.map((part, i) => {
        const cite = part.match(/^\[(?:#(\d+) )?p\.\s?(\d+)\]$/);
        if (cite) {
          return (
            <button key={i} type="button" className="link" onClick={() => onCite(Number(cite[2]), cite[1] ? Number(cite[1]) : undefined)}>
              {label ? `[${label(Number(cite[2]), cite[1] ? Number(cite[1]) : undefined)}]` : part}
            </button>
          );
        }
        if (part.startsWith('**') && part.endsWith('**')) return <strong key={i}>{part.slice(2, -2)}</strong>;
        return <Fragment key={i}>{part}</Fragment>;
      })}
    </div>
  );
}
