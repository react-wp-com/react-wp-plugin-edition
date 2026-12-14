import type { AdminNavItem } from './adminNavigation';
import { normalize } from './settingsInfo/search';

/** What one admin search hit does when it is chosen. */
export interface AdminHit {
  key: string;
  group: string;
  title: string;
  /** Where it lives, e.g. "Settings → Site". */
  path?: string;
  snippet?: string;
  thumb?: string;
  run: () => void;
}

/** The query as plain lowercase words; accents and punctuation removed. */
export const queryWords = (query: string): string[] => normalize(query).split(' ').filter(Boolean);

/**
 * How well `text` answers `words`: 0 unless every word appears (as a whole word or the start of one, or anywhere
 * inside it for words of three letters or more); more for an exact or leading match, and for a shorter text.
 */
export function textScore(text: string, words: string[]): number {
  if (!words.length) return 0;
  const haystack = normalize(text);
  if (!haystack) return 0;
  const parts = haystack.split(' ');
  let score = 0;
  for (const word of words) {
    if (parts.includes(word)) score += 4;
    else if (parts.some((part) => part.startsWith(word))) score += 3;
    else if (word.length >= 3 && haystack.includes(word)) score += 1.5;
    else return 0;
  }
  if (haystack === words.join(' ')) score += 8;
  else if (haystack.startsWith(words.join(' '))) score += 3;
  return score + Math.max(0, 2 - haystack.length / 60);
}

export interface ScreenHit {
  section: string;
  subsection?: string;
  title: string;
  path: string;
  snippet: string;
  score: number;
}

/**
 * Every sidebar screen the person can open (core and plugin pages, and each of their tabs), ranked. `describe`
 * adds the sentence under a screen's heading where one is known (Settings tabs).
 */
export function searchScreens(
  navigation: AdminNavItem[],
  words: string[],
  describe: (section: string, subsection: string) => string = () => '',
): ScreenHit[] {
  const hits: ScreenHit[] = [];
  for (const item of navigation) {
    const topScore = textScore(item.label, words);
    if (topScore) {
      hits.push({ section: item.id, title: item.label, path: item.plugin ? 'Plugin page' : 'Admin menu', snippet: describe(item.id, ''), score: topScore + 2 });
    }
    for (const sub of item.submenu || []) {
      const note = describe(item.id, sub.id);
      const own = textScore(sub.label, words);
      const score = Math.max(
        own ? own + 1 : 0,
        textScore(`${item.label} ${sub.label}`, words),
        textScore(note, words) * 0.4,
      );
      if (score > 0) {
        hits.push({ section: item.id, subsection: sub.id, title: `${item.label} → ${sub.label}`, path: item.plugin ? 'Plugin page' : 'Admin menu', snippet: note, score });
      }
    }
  }
  return hits.sort((a, b) => b.score - a.score);
}

/** The visible text of the screen being shown, for "On this screen" results. */
export interface ScreenText {
  text: string;
  element: HTMLElement;
}

const SCREEN_SELECTOR = 'h1, h2, h3, h4, legend, label, th, td, li, dt, dd, summary, button, a, p, [role="tab"], [data-setting-id]';

/** Short pieces of text on the admin screen: headings, labels, table cells, buttons, links and notes. Never field values. */
export function collectScreenText(root: ParentNode | null): ScreenText[] {
  if (!root) return [];
  const seen = new Set<string>();
  const found: ScreenText[] = [];
  root.querySelectorAll<HTMLElement>(SCREEN_SELECTOR).forEach((element) => {
    if (element.closest('[role="search"], script, style, [aria-hidden="true"], [hidden]')) return;
    // A label that wraps a field would otherwise read out the field's options.
    const clone = element.cloneNode(true) as HTMLElement;
    clone.querySelectorAll('input, select, textarea, option, button[data-setting-id], svg, style, script').forEach((node) => node.remove());
    const text = (clone.textContent || '').replace(/\s+/g, ' ').trim();
    if (text.length < 2 || text.length > 160) return;
    const key = normalize(text);
    if (!key || seen.has(key)) return;
    seen.add(key);
    found.push({ text, element });
  });
  return found;
}
