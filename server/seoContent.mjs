/**
 * The page's own content, written into the HTML the server sends (after <div id="root">), so that
 * "View source", search crawlers and link scrapers read the page without running JavaScript.
 *
 * Order is the SEO order: the <h1> title, the featured image, the image's alt text as a paragraph, then
 * the content. The sidebar is not in this block; in the live page it comes after the content in the
 * document and is moved with CSS only (`.rwpt-sidebar-left > aside { order: -1 }`), so the source order stays
 * content-first whichever side it is shown on.
 *
 * It sits after #root and index.html hides it once the app has drawn the page (`rwp-app-ready`), so it is never shown twice.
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

/** Menu links from Menus → Menus (`menu_links`): a label and an address on this site or https. */
export const safeMenu = (raw) => {
  let list = raw;
  if (typeof raw === 'string') {
    try { list = JSON.parse(raw); } catch { list = []; }
  }
  return (Array.isArray(list) ? list : [])
    .filter((link) => link && typeof link.label === 'string' && typeof link.url === 'string')
    .map((link) => ({ name: link.label.trim().slice(0, 80), url: link.url.trim() }))
    .filter((link) => link.name && /^(?:https?:\/\/|\/(?!\/))[^\s"'<>\\]*$/i.test(link.url))
    .slice(0, 30);
};

/**
 * The block for one page, post or archive, with the landmarks a crawler looks for: <header> with the site name and
 * the main <nav>, <main> with a breadcrumb <nav> and the <article>, and a <footer>. `image` is `{ alt_text, width,
 * height }` from the media library for the page's social image, when it is there; the alt text falls back to the
 * page title, as an image must say something. `site` is `{ title, menu, category }`.
 *
 * @returns {string} '' when there is no title to write
 */
export function buildSeoBody({ page, image = null, site = {} }) {
  const title = String(page?.title ?? '').trim();
  if (!title) return '';
  const siteTitle = String(site.title || '').trim();
  const menu = safeMenu(site.menu);
  const category = site.category?.slug && site.category?.name ? site.category : null;
  const crumbs = [
    siteTitle && { name: siteTitle, url: '/' },
    category && { name: category.name, url: `/category/${encodeURIComponent(category.slug)}` },
    { name: title, url: '' },
  ].filter(Boolean);
  const anchor = (item) => (item.url
    ? `<a href="${escapeHtml(item.url)}"${/^https?:/i.test(item.url) ? ' rel="noopener"' : ''}>${escapeHtml(item.name)}</a>`
    : escapeHtml(item.name));
  const src = safeImageUrl(page.og_image);
  const alt = String(page.featured_image_alt || '').trim() || String(image?.alt_text || '').trim() || title;
  const dimension = (name, value) => (Number.isInteger(value) && value > 0 && value < 20000 ? ` ${name}="${value}"` : '');
  const width = dimension('width', image?.width);
  const height = dimension('height', image?.height);
  const content = looksLikeHtml(page.content) ? cleanContentHtml(page.content) : '';
  const description = !content && page.meta_description ? `<p>${escapeHtml(String(page.meta_description).trim())}</p>` : '';
  return [
    '<div id="rwp-seo-content">',
    (siteTitle || menu.length) && '<header>',
    siteTitle && `<p><a href="/">${escapeHtml(siteTitle)}</a></p>`,
    menu.length && `<nav aria-label="Main menu"><ul>${menu.map((item) => `<li>${anchor(item)}</li>`).join('')}</ul></nav>`,
    (siteTitle || menu.length) && '</header>',
    '<main>',
    crumbs.length > 1 && `<nav aria-label="Breadcrumb"><ol>${crumbs.map((item) => `<li>${anchor(item)}</li>`).join('')}</ol></nav>`,
    `<article${page.is_post ? ' itemscope itemtype="https://schema.org/BlogPosting"' : ''}>`,
    `<h1>${escapeHtml(title)}</h1>`,
    src && `<figure><img src="${escapeHtml(src)}" alt="${escapeHtml(alt)}"${width}${height} fetchpriority="high" decoding="async" /></figure>`,
    src && `<p>${escapeHtml(alt)}</p>`,
    description,
    content && `<div>${content}</div>`,
    '</article>',
    '</main>',
    siteTitle && `<footer><p>© ${new Date().getFullYear()} ${escapeHtml(siteTitle)}</p></footer>`,
    '</div>',
  ].filter(Boolean).join('\n');
}

/**
 * `shell` with `body` written after its empty app root. It stays visible, and the app stays hidden, until the app has
 * drawn the page (`rwp-app-ready` on <html>, src/lib/seoShell.ts; the rules are in index.html). It is a sibling of
 * #root, not inside it, so React's first render cannot wipe it before the page is ready. '' when the shell has no
 * such root.
 */
export function withSeoBody(shell, body) {
  if (!body || !String(shell).includes('<div id="root"></div>')) return '';
  let html = String(shell);
  // The boot screen is hidden whenever this copy is present, so its markup is not sent. Its CSS and script stay: the
  // app draws the same screen for later waits, and the script ignores a missing element.
  html = html
    .replace(/<div id="rwp-boot"[\s\S]*?<p class="rwp-boot-detail"[^>]*><\/p>\s*<\/div>/, '')
    .replace(/<script>\s*\/\/ The first stretch of the bar[\s\S]*?<\/script>/, '');
  // The page's text comes before the module preloads in the document, so they no longer sit in front of it. They are
  // body-allowed link types and still start fetching while the HTML is parsed.
  const preloads = [];
  html = html.replace(/\s*<link rel="modulepreload"[^>]*>/g, (tag) => { preloads.push(tag.trim()); return ''; });
  return html.replace('<div id="root"></div>', () => `<div id="root"></div>\n    ${body}${preloads.length ? `\n    ${preloads.join('\n    ')}` : ''}`);
}
