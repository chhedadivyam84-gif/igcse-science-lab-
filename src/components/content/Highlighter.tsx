'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Highlighter as HighlighterIcon, Loader2, Trash2, X } from 'lucide-react';

import { cn } from '@/lib/utils';
import {
  HIGHLIGHT_COLOURS,
  applyHighlights,
  clearMarks,
  readSelection,
  type HighlightColour,
  type StoredHighlight,
} from '@/lib/highlight';

/**
 * Lets a student highlight passages of a lesson, and keeps them.
 *
 * The toolbar sits down the right-hand side: pick a colour, select text, and it
 * is saved against the account, so it is still there on the next visit and on
 * another device. Tapping an existing highlight removes it.
 *
 * Highlighting is off until the student turns it on. Left always-on, every
 * ordinary text selection — copying a definition, using find-in-page — would
 * become a highlight.
 */

const SWATCH: Record<HighlightColour, string> = {
  yellow: 'bg-[#fde68a]',
  green: 'bg-[#bbf7d0]',
  blue: 'bg-[#bfdbfe]',
  pink: 'bg-[#fbcfe8]',
};

export function Highlighter({
  subtopicId,
  targetId,
  region = 'lesson',
}: {
  subtopicId: string;
  /** id of the element whose text can be highlighted. */
  targetId: string;
  region?: string;
}) {
  const [on, setOn] = useState(false);
  const [colour, setColour] = useState<HighlightColour>('yellow');
  const [highlights, setHighlights] = useState<StoredHighlight[]>([]);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const rootRef = useRef<HTMLElement | null>(null);

  const target = useCallback(() => {
    if (!rootRef.current) rootRef.current = document.getElementById(targetId);
    return rootRef.current;
  }, [targetId]);

  // Load what the student highlighted last time, and paint it.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/highlights?subtopicId=${encodeURIComponent(subtopicId)}`);
        if (!res.ok) return;
        const data = await res.json();
        if (cancelled) return;
        const mine = (data.highlights as StoredHighlight[]).filter((h) => h.region === region);
        setHighlights(mine);
      } finally {
        if (!cancelled) setLoaded(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [subtopicId, region]);

  // Repaint whenever the set changes. Stale ranges are dropped server-side too.
  useEffect(() => {
    const root = target();
    if (!root || !loaded) return;
    const stale = applyHighlights(root, highlights);
    if (stale.length) {
      setHighlights((current) => current.filter((h) => !stale.includes(h.id)));
      for (const id of stale) {
        void fetch(`/api/highlights?id=${encodeURIComponent(id)}`, { method: 'DELETE' });
      }
    }
    return () => {
      // Leave the prose exactly as the server rendered it on unmount.
      clearMarks(root);
    };
  }, [highlights, loaded, target]);

  // Removing a highlight by tapping it.
  useEffect(() => {
    const root = target();
    if (!root) return;
    const onClick = (event: MouseEvent) => {
      const mark = (event.target as HTMLElement | null)?.closest?.('mark[data-highlight-id]');
      if (!mark) return;
      const id = (mark as HTMLElement).dataset.highlightId;
      if (!id) return;
      event.preventDefault();
      setHighlights((current) => current.filter((h) => h.id !== id));
      void fetch(`/api/highlights?id=${encodeURIComponent(id)}`, { method: 'DELETE' });
    };
    root.addEventListener('click', onClick);
    return () => root.removeEventListener('click', onClick);
  }, [target]);

  // Saving a new selection, on mouse-up and on touch-end for phones.
  useEffect(() => {
    if (!on) return;
    const root = target();
    if (!root) return;

    const capture = async () => {
      const picked = readSelection(root);
      if (!picked) return;
      window.getSelection()?.removeAllRanges();

      setBusy(true);
      try {
        const res = await fetch('/api/highlights', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ subtopicId, region, colour, ...picked }),
        });
        if (!res.ok) return;
        const data = await res.json();
        if (data.highlight) {
          setHighlights((current) => [...current, data.highlight as StoredHighlight]);
          setSaved(true);
          window.setTimeout(() => setSaved(false), 1200);
        }
      } finally {
        setBusy(false);
      }
    };

    const onEnd = () => {
      // Let the browser finish settling the selection first.
      window.setTimeout(() => void capture(), 10);
    };

    document.addEventListener('mouseup', onEnd);
    document.addEventListener('touchend', onEnd);
    return () => {
      document.removeEventListener('mouseup', onEnd);
      document.removeEventListener('touchend', onEnd);
    };
  }, [on, colour, subtopicId, region, target]);

  async function clearAll() {
    const ids = highlights.map((h) => h.id);
    setHighlights([]);
    await Promise.all(
      ids.map((id) => fetch(`/api/highlights?id=${encodeURIComponent(id)}`, { method: 'DELETE' })),
    );
  }

  return (
    <div
      className={cn(
        // Pinned down the right on a laptop; a normal panel on a phone, where a
        // floating bar would sit on top of the text being read.
        'rounded-card border border-line bg-surface p-3',
        'lg:fixed lg:right-4 lg:top-1/2 lg:z-30 lg:-translate-y-1/2 lg:w-14 lg:p-2 lg:shadow-lift',
      )}
    >
      <div className="flex items-center gap-2 lg:flex-col lg:gap-2">
        <button
          type="button"
          onClick={() => setOn((v) => !v)}
          aria-pressed={on}
          title={on ? 'Stop highlighting' : 'Highlight text'}
          className={cn(
            'flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border transition-colors',
            on ? 'border-accent bg-accent/12 text-accent' : 'border-line text-ink-muted hover:text-ink',
          )}
        >
          {on ? <X className="h-4 w-4" /> : <HighlighterIcon className="h-4 w-4" />}
        </button>

        {HIGHLIGHT_COLOURS.map((c) => (
          <button
            key={c}
            type="button"
            onClick={() => {
              setColour(c);
              setOn(true);
            }}
            aria-label={`Highlight in ${c}`}
            aria-pressed={on && colour === c}
            className={cn(
              'h-10 w-10 shrink-0 rounded-lg border-2 transition-transform',
              SWATCH[c],
              on && colour === c ? 'border-ink scale-105' : 'border-transparent hover:scale-105',
            )}
          />
        ))}

        <span className="ml-auto flex items-center gap-2 lg:ml-0 lg:flex-col">
          {busy ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin text-ink-faint" />
          ) : saved ? (
            <Check className="h-3.5 w-3.5 text-positive" />
          ) : (
            <span className="font-mono text-xs text-ink-faint">{highlights.length}</span>
          )}

          {highlights.length > 0 && (
            <button
              type="button"
              onClick={clearAll}
              title="Remove all highlights on this page"
              className="flex h-10 w-10 items-center justify-center rounded-lg border border-line text-ink-faint transition-colors hover:border-negative/40 hover:text-negative"
            >
              <Trash2 className="h-4 w-4" />
            </button>
          )}
        </span>
      </div>

      <p className="mt-2 text-xs text-ink-faint lg:hidden">
        {on ? 'Select any text to highlight it. Tap a highlight to remove it.' : 'Highlight the lesson — your marks are saved.'}
      </p>
    </div>
  );
}
