'use client';
import { Fragment } from 'react';
import { richParts } from '@/lib/text';

/** AI text with **bold** and clickable page citations like [p.12] or [#2 p.12] (lib/text.ts richParts). */
/** label: how a citation reads on screen (the AI writes file pages as p.N); by default as written. */
export function Rich({ text, onCite, label }: { text: string; onCite: (page: number, book?: number) => void; label?: (page: number, book?: number) => string }) {
  return (
    <div className="rich">
      {richParts(text).map((part, i) => typeof part === 'string' ? <Fragment key={i}>{part}</Fragment>
        : 'bold' in part ? <strong key={i}>{part.bold}</strong>
        : part.cites.map((c, j) => (
          <button key={`${i}.${j}`} type="button" className="link" onClick={() => onCite(c.page, c.book)}>
            [{label ? label(c.page, c.book) : `${c.book ? `#${c.book} ` : ''}p.${c.page}`}]
          </button>
        )))}
    </div>
  );
}
