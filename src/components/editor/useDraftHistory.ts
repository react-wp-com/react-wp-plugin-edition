import { useEffect, useRef, useState } from 'react';
import { openHistory, pushStep, writeHistory, type DraftHistory } from '../../lib/editorDrafts';

/** How long typing pauses before it becomes one undo step. */
const PAUSE_MS = 400;

/**
 * Undo/redo that survives closing the page: steps of `value` kept under `key`.
 * With no key it does nothing, and the editor uses TipTap's own history.
 */
export function useDraftHistory(key: string | undefined, value: string) {
  const [initial] = useState<DraftHistory | null>(() => (key ? openHistory(key, value) : null));
  const history = useRef(initial);
  const latest = useRef(value);
  const [, setVersion] = useState(0);

  const commit = (next: DraftHistory) => {
    history.current = next;
    if (key) writeHistory(key, next);
    setVersion((version) => version + 1);
  };

  /** Records what is on screen without waiting for the pause. */
  const flush = () => {
    if (!history.current) return;
    const next = pushStep(history.current, latest.current);
    if (next !== history.current) commit(next);
  };

  useEffect(() => {
    latest.current = value;
    if (!key) return undefined;
    const timer = window.setTimeout(flush, PAUSE_MS);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, value]);

  useEffect(() => {
    if (!key) return undefined;
    // Closing or reloading the tab must not lose the last, still-pausing step.
    const save = () => {
      if (history.current) writeHistory(key, pushStep(history.current, latest.current));
    };
    window.addEventListener('pagehide', save);
    return () => window.removeEventListener('pagehide', save);
  }, [key]);

  /** Moves one step back (-1) or forward (1) and returns that text, or null at either end. */
  const step = (direction: -1 | 1): string | null => {
    flush();
    const current = history.current;
    const html = current?.entries[current.index + direction];
    if (!current || html === undefined) return null;
    latest.current = html;
    commit({ entries: current.entries, index: current.index + direction });
    return html;
  };

  const current = history.current;
  const pending = Boolean(current) && current!.entries[current!.index] !== value;
  return {
    step,
    canUndo: Boolean(current) && (current!.index > 0 || pending),
    canRedo: Boolean(current) && !pending && current!.index < current!.entries.length - 1,
  };
}
