/**
 * Unsaved work in the content editor, kept in this browser's localStorage until it is saved:
 * the form as a whole (`PageEditor`) and the text's undo/redo steps (`ClassicEditor`).
 * Every read and write is allowed to fail (private window, full storage): the editor then works
 * as before, just without the safety net.
 */

export interface FormDraft<T> {
  form: T;
  /** `updated_at` of the saved row the edits started from; '' for new content. */
  base: string;
  savedAt: string;
}

export interface DraftHistory {
  entries: string[];
  index: number;
}

const formKey = (key: string) => `rwp.draft.${key}`;
const historyKey = (key: string) => `rwp.draft-history.${key}`;

const MAX_STEPS = 100;
/** Across all steps of one item. localStorage holds about 5 million characters for the whole site. */
const MAX_CHARS = 1_000_000;

const storage = (): Storage | null => {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
};

const read = (key: string): unknown => {
  try {
    return JSON.parse(storage()?.getItem(key) ?? 'null');
  } catch {
    return null;
  }
};

const write = (key: string, value: unknown) => {
  try {
    storage()?.setItem(key, JSON.stringify(value));
  } catch {
    // Full or blocked storage: nothing to do but keep editing.
  }
};

const remove = (key: string) => {
  try {
    storage()?.removeItem(key);
  } catch {
    // Blocked storage.
  }
};

export function readFormDraft<T>(key: string): FormDraft<T> | null {
  const draft = read(formKey(key)) as FormDraft<T> | null;
  return draft && typeof draft.form === 'object' && draft.form ? draft : null;
}

export const writeFormDraft = <T>(key: string, form: T, base: string) =>
  write(formKey(key), { form, base, savedAt: new Date().toISOString() } satisfies FormDraft<T>);

export const removeFormDraft = (key: string) => remove(formKey(key));

/** Adds a step after the current one, dropping anything that could still be redone. */
export function pushStep(history: DraftHistory, html: string): DraftHistory {
  if (history.entries[history.index] === html) return history;
  const entries = [...history.entries.slice(0, history.index + 1), html];
  let size = entries.reduce((total, entry) => total + entry.length, 0);
  // The newest step and the one before it always stay, so undo still works on a very long page.
  while (entries.length > 2 && (entries.length > MAX_STEPS || size > MAX_CHARS)) size -= entries.shift()!.length;
  return { entries, index: entries.length - 1 };
}

/** The stored steps with `current` as the present one. */
export function openHistory(key: string, current: string): DraftHistory {
  const stored = read(historyKey(key)) as DraftHistory | null;
  if (!stored || !Array.isArray(stored.entries) || typeof stored.entries[stored.index] !== 'string') {
    return { entries: [current], index: 0 };
  }
  return pushStep(stored, current);
}

export const writeHistory = (key: string, history: DraftHistory) => write(historyKey(key), history);

export const removeHistory = (key: string) => remove(historyKey(key));
