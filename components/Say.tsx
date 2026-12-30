'use client';
import { useEffect, useState } from 'react';

/** Reads an English word or sentence aloud with this device's own voice: free, nothing is sent. Hidden where there is none. */
export function Say({ text, label = '듣기' }: { text: string; label?: string }) {
  const [can, setCan] = useState(false);
  useEffect(() => { setCan('speechSynthesis' in window); }, []);
  if (!can) return null;
  return (
    <button aria-label={`${label}: ${text}`} onClick={() => {
      const u = new SpeechSynthesisUtterance(text);
      u.lang = 'en-US';
      u.rate = 0.9;
      speechSynthesis.cancel(); // a second tap starts again instead of queueing
      speechSynthesis.speak(u);
    }}>🔊 {label}</button>
  );
}
