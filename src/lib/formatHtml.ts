/**
 * Lays HTML out for the text editor's Text tab, the way Prettier does: one block per line, nesting
 * indented, long lines wrapped. It only adds line breaks where a browser ignores them (around blocks,
 * in place of an existing space, between a tag's attributes), so the page looks the same.
 * <pre>, <textarea>, <script> and <style> are left exactly as written.
 */

const WIDTH = 80;

const BLOCKS = new Set([
  'address', 'article', 'aside', 'audio', 'blockquote', 'caption', 'col', 'colgroup', 'dd', 'details', 'div', 'dl', 'dt',
  'figcaption', 'figure', 'footer', 'form', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'hr', 'iframe', 'li', 'main',
  'nav', 'ol', 'p', 'picture', 'pre', 'script', 'section', 'source', 'style', 'summary', 'table', 'tbody', 'td',
  'textarea', 'tfoot', 'th', 'thead', 'tr', 'ul', 'video',
]);
const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);

// A comment, a raw element with its contents, a tag, or text.
const TOKEN = /<!--[\s\S]*?(?:-->|$)|<(pre|textarea|script|style)\b(?:[^>"']|"[^"]*"|'[^']*')*>[\s\S]*?(?:<\/\1\s*>|$)|<\/?[a-zA-Z][\w:-]*(?:[^>"']|"[^"]*"|'[^']*')*>|[^<]+|</gi;

const tagName = (token: string) => /^<\/?([a-zA-Z][\w:-]*)/.exec(token)?.[1].toLowerCase() ?? '';

/** A long opening tag gets one attribute per line. */
const tagLines = (tag: string, pad: string): string[] => {
  if (pad.length + tag.length <= WIDTH) return [pad + tag];
  const parts = /^<([\w:-]+)([\s\S]*?)(\/?)>$/.exec(tag);
  const attributes = parts?.[2].match(/[^\s=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'>]+))?/g);
  if (!parts || !attributes) return [pad + tag];
  return [`${pad}<${parts[1]}`, ...attributes.map((attribute) => `${pad}  ${attribute}`), `${pad}${parts[3]}>`];
};

/** Words and inline tags, wrapped only where there already was a space. */
const inlineLines = (run: string, pad: string): string[] => {
  const words = run.trim().match(/(?:<(?:[^>"']|"[^"]*"|'[^']*')*>|[^\s<]|<)+/g) ?? [];
  const lines: string[] = [];
  let line = '';
  for (const word of words) {
    if (line && pad.length + line.length + 1 + word.length > WIDTH) {
      lines.push(pad + line);
      line = word;
    } else line = line ? `${line} ${word}` : word;
  }
  if (line) lines.push(pad + line);
  return lines;
};

export function formatHtml(html: string): string {
  const out: string[] = [];
  const open: string[] = [];
  let run = '';
  /** Index in `out` of the block tag that has had nothing after it but inline content. */
  let opened = -1;
  const pad = () => '  '.repeat(open.length);

  const flush = () => {
    if (run.trim()) out.push(...inlineLines(run, pad()));
    run = '';
  };

  for (const match of html.matchAll(TOKEN)) {
    const token = match[0];
    const name = tagName(token);
    const raw = Boolean(match[1]);
    // A picture the editor laid out as its own block gets its own lines too.
    if (!BLOCKS.has(name) && !(name === 'img' && /display:\s*block/.test(token))) {
      if (token.startsWith('<!--') && !run.trim()) {
        out.push(pad() + token);
        opened = -1;
      } else run += token;
      continue;
    }
    if (raw) {
      flush();
      // Unindented inside: any space added there would show on the page.
      out.push(pad() + token);
      opened = -1;
    } else if (token.startsWith('</')) {
      const depth = open.lastIndexOf(name);
      // Short content stays on one line: <p>text</p>.
      const joined = opened === out.length - 1 && opened >= 0 && depth === open.length - 1 ? `${out[opened]}${run.trim()}${token}` : '';
      if (joined && joined.length <= WIDTH && !run.includes('<br')) {
        out[opened] = joined;
        run = '';
        open.length = depth;
      } else {
        flush();
        if (depth >= 0) open.length = depth;
        out.push(pad() + token);
      }
      opened = -1;
    } else {
      flush();
      out.push(...tagLines(token, pad()));
      opened = VOID.has(name) ? -1 : out.length - 1;
      if (!VOID.has(name)) open.push(name);
    }
  }
  flush();
  return out.join('\n');
}
