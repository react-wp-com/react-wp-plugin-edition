/**
 * The page's own content, written into the HTML the server sends (inside <div id="root">), so that
 * "View source", search crawlers and link scrapers read the page without running JavaScript.
 *
 * Order is the SEO order: the <h1> title, the featured image, the image's alt text as a paragraph, then
 * the content. The sidebar is not in this block; in the live page it comes after the content in the
 * document and is moved with CSS only (`.rwpt-sidebar-left > aside { order: -1 }`), so the source order stays
 * content-first whichever side it is shown on.
 *
 * React replaces this block when the app starts (createRoot clears #root), so it is never shown twice.
 * The HTML here comes from the database and may have been written by a contributor, so it passes through
 * a strict allow-list first: no scripts, styles, frames, forms, event handlers or `javascript:` links.
 */

const escapeHtml = (value) => String(value ?? '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&#39;');

/** Tags kept as they are. Every other tag is dropped and its text kept. */
const KEEP = new Set([
  'p', 'br', 'hr', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'li', 'blockquote', 'strong', 'b', 'em', 'i', 'u', 's', 'small', 'sub', 'sup',
  'a', 'img', 'figure', 'figcaption', 'pre', 'code', 'span', 'div', 'section', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'dl', 'dt', 'dd',
]);
/** Tags removed together with everything inside them. */
const DROP_WITH_CONTENT = /<(script|style|iframe|object|embed|noscript|template|form|svg|math|textarea|select|button|head|title)\b[\s\S]*?<\/\1\s*>/gi;
const VOID = new Set(['br', 'hr', 'img']);
const ATTRIBUTES = {
  a: ['href', 'title'],
  img: ['src', 'alt', 'width', 'height', 'title'],
  th: ['colspan', 'rowspan'],
  td: ['colspan', 'rowspan'],
};
const SAFE_URL = /^(?:https?:\/\/|\/(?!\/)|#|mailto:|tel:)/i;
const TAG = /<(\/?)([a-zA-Z][a-zA-Z0-9-]*)((?:"[^"]*"|'[^']*'|[^'">])*?)(\/?)>/g;
const ATTRIBUTE = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;

const decodeEntities = (value) => String(value)
  .replace(/&#(\d+);/g, (_m, code) => String.fromCodePoint(Math.min(Number(code), 0x10ffff)))
  .replace(/&#x([0-9a-f]+);/gi, (_m, code) => String.fromCodePoint(Math.min(parseInt(code, 16), 0x10ffff)))
  .replace(/&(amp|lt|gt|quot|apos|nbsp);/g, (_m, name) => ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' })[name]);

const keptAttributes = (tag, raw) => {
  const allowed = ATTRIBUTES[tag];
  if (!allowed) return '';
  const out = [];
  ATTRIBUTE.lastIndex = 0;
  let match;
  while ((match = ATTRIBUTE.exec(raw))) {
    const name = match[1].toLowerCase();
    if (!allowed.includes(name)) continue;
    // Entities are decoded before the check, or "java&#115;cript:" would slip past it.
    const value = decodeEntities(match[2] ?? match[3] ?? match[4] ?? '').trim();
    const bare = value.replace(/[\u0000- ]+/g, '');
    if ((name === 'href' || name === 'src') && !SAFE_URL.test(bare)) continue;
    if ((name === 'width' || name === 'height' || name === 'colspan' || name === 'rowspan') && !/^\d{1,5}$/.test(value)) continue;
    out.push(`${name}="${escapeHtml(value)}"`);
  }
  if (tag === 'img') out.push('loading="eager"');
  if (tag === 'a' && out.some((item) => item.startsWith('href="http'))) out.push('rel="noopener"');
  return out.length ? ` ${out.join(' ')}` : '';
};

/** `html` reduced to the allow-list above. Shortcodes such as [rwp_latest] are removed. */
export function cleanContentHtml(html) {
  let source = String(html ?? '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\[\/?rwp[\w-]*[^\]]*\]/gi, '');
  // Twice, so "<scr<script></script>ipt>" cannot rebuild a tag out of what the first pass leaves.
  source = source.replace(DROP_WITH_CONTENT, '').replace(DROP_WITH_CONTENT, '');
  let out = '';
  let cursor = 0;
  TAG.lastIndex = 0;
  let match;
  while ((match = TAG.exec(source))) {
    const [whole, closing, rawName, attributes = ''] = match;
    const name = rawName.toLowerCase();
    out += escapeStray(source.slice(cursor, match.index));
    cursor = match.index + whole.length;
    // The page has exactly one <h1>: its title. One in the content becomes an <h2>.
    const tag = name === 'h1' ? 'h2' : name;
    if (!KEEP.has(tag)) continue;
    if (closing) {
      if (!VOID.has(tag)) out += `</${tag}>`;
      continue;
    }
    out += `<${tag}${keptAttributes(tag, attributes)}${VOID.has(tag) ? ' /' : ''}>`;
  }
  return out + escapeStray(source.slice(cursor));
}

/** Text between tags: a "<" that did not start a tag must not be able to start one later. */
const escapeStray = (text) => String(text).replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** The content is the page builder's JSON (or something else that is not HTML): there is nothing to write. */
const looksLikeHtml = (content) => {
  const text = String(content ?? '').trim();
  if (!text) return false;
  if (text.startsWith('{')) return false;
  if (text.startsWith('[')) {
    try { JSON.parse(text); return false; } catch { /* a shortcode, not JSON */ }
  }
  return true;
};

const safeImageUrl = (value) => {
  const url = String(value ?? '').trim();
  return /^(?:https?:\/\/|\/(?!\/))[^\s"'<>\\]+$/i.test(url) ? url : '';
};

/**
 * The block for one page, post or archive. `image` is `{ alt, width, height }` from the media library for the
 * page's social image, when it is there; the alt text falls back to the page title, as an image must say
 * something.
 *
 * @returns {string} '' when there is no title to write
 */
export function buildSeoBody({ page, image = null }) {
  const title = String(page?.title ?? '').trim();
  if (!title) return '';
  const src = safeImageUrl(page.og_image);
  const alt = String(image?.alt_text || '').trim() || title;
  const dimension = (name, value) => (Number.isInteger(value) && value > 0 && value < 20000 ? ` ${name}="${value}"` : '');
  const width = dimension('width', image?.width);
  const height = dimension('height', image?.height);
  const content = looksLikeHtml(page.content) ? cleanContentHtml(page.content) : '';
  const description = !content && page.meta_description ? `<p>${escapeHtml(String(page.meta_description).trim())}</p>` : '';
  return [
    '<div id="rwp-seo-content">',
    `<article${page.is_post ? ' itemscope itemtype="https://schema.org/BlogPosting"' : ''}>`,
    `<h1>${escapeHtml(title)}</h1>`,
    src && `<figure><img src="${escapeHtml(src)}" alt="${escapeHtml(alt)}"${width}${height} loading="eager" /></figure>`,
    src && `<p>${escapeHtml(alt)}</p>`,
    description,
    content && `<div>${content}</div>`,
    '</article>',
    '</div>',
  ].filter(Boolean).join('\n');
}

/** `shell` with `body` written inside its empty app root. '' when the shell has no such root. */
export function withSeoBody(shell, body) {
  if (!body || !String(shell).includes('<div id="root"></div>')) return '';
  return String(shell).replace('<div id="root"></div>', () => `<div id="root">${body}</div>`);
}
