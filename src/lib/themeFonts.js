/**
 * Theme Editor → Fonts, and the font list of the text editor. Shared by the app and server/seo.mjs.
 *
 * The standard fonts are stacks of fonts devices already have, so nothing is downloaded and no other
 * site hears about a visitor. A site can add its own: a font file, or a Google Fonts stylesheet.
 */

/** @typedef {{ name: string, url: string }} CustomFont */
/** @typedef {{ body: string, heading: string, custom: CustomFont[] }} ThemeFonts */

/** [name, CSS font-family value] */
export const standardFonts = /** @type {Array<[string, string]>} */ ([
  ['System interface', "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif"],
  ['Arial', 'Arial, Helvetica, sans-serif'],
  ['Helvetica Neue', "'Helvetica Neue', Helvetica, Arial, sans-serif"],
  ['Verdana', 'Verdana, Geneva, sans-serif'],
  ['Tahoma', 'Tahoma, Geneva, sans-serif'],
  ['Trebuchet MS', "'Trebuchet MS', sans-serif"],
  ['Segoe UI', "'Segoe UI', Candara, sans-serif"],
  ['Gill Sans', "'Gill Sans', 'Gill Sans MT', Calibri, sans-serif"],
  ['Century Gothic', "'Century Gothic', Futura, sans-serif"],
  ['Optima', 'Optima, Candara, sans-serif'],
  ['Georgia', 'Georgia, serif'],
  ['Times New Roman', "'Times New Roman', Times, serif"],
  ['Garamond', 'Garamond, serif'],
  ['Palatino', "'Palatino Linotype', Palatino, 'Book Antiqua', serif"],
  ['Cambria', 'Cambria, Georgia, serif'],
  ['Baskerville', "Baskerville, 'Libre Baskerville', serif"],
  ['Rockwell (slab)', "Rockwell, 'Rockwell Nova', 'Roboto Slab', serif"],
  ['Courier New', "'Courier New', Courier, monospace"],
  ['Consolas', 'Consolas, Menlo, Monaco, monospace'],
  ['Impact', "Impact, Haettenschweiler, 'Arial Narrow Bold', sans-serif"],
  ['Comic Sans', "'Comic Sans MS', 'Comic Sans', cursive"],
  ['Cursive', 'cursive'],
]);

export const maxCustomFonts = 20;

const NAME = /^[A-Za-z0-9][A-Za-z0-9 _-]{0,39}$/;
/** Anything that could end a CSS string or the <style> element. */
const UNSAFE_URL = /["'\\<>\s()]/;
const FONT_FILE = /\.(woff2|woff|ttf|otf)$/i;
/** @type {Record<string, string>} */
const FORMATS = { woff2: 'woff2', woff: 'woff', ttf: 'truetype', otf: 'opentype' };

/** 'stylesheet', 'file' or null for an address that is not accepted. */
const urlKind = (/** @type {string} */ url) => {
  if (!url || url.length > 500 || UNSAFE_URL.test(url)) return null;
  const local = url.startsWith('/') && !url.startsWith('//');
  let parsed;
  try {
    parsed = new URL(url, 'https://this.site');
  } catch {
    return null;
  }
  if (!local && !url.startsWith('https://')) return null;
  if (parsed.hostname === 'fonts.googleapis.com' && parsed.pathname.startsWith('/css')) return 'stylesheet';
  return FONT_FILE.test(parsed.pathname) ? 'file' : null;
};

/** Why this font cannot be added, or '' when it can. */
export const customFontProblem = (/** @type {string} */ name, /** @type {string} */ url) => {
  if (!NAME.test(name.trim())) return 'Give the font a name of up to 40 letters, numbers, spaces, - or _.';
  if (standardFonts.some(([known]) => known.toLowerCase() === name.trim().toLowerCase())) return 'That name belongs to a standard font. Use another one.';
  if (!urlKind(url.trim())) return 'Use an https:// address (or a /path on this site) of a .woff2, .woff, .ttf or .otf file, or a Google Fonts stylesheet (https://fonts.googleapis.com/css2?family=…).';
  return '';
};

export const customFontStack = (/** @type {string} */ name) => `'${name}', sans-serif`;

/** The CSS font-family for a chosen font name; '' for the theme default or a name that is gone. */
export const fontStack = (/** @type {string} */ name, /** @type {CustomFont[]} */ custom = []) => {
  const standard = standardFonts.find(([known]) => known === name);
  if (standard) return standard[1];
  return custom.some((font) => font.name === name) ? customFontStack(name) : '';
};

/**
 * Keeps valid entries only: these strings are written into a <style> element.
 * @param {unknown} raw
 * @returns {ThemeFonts}
 */
export const normalizeThemeFonts = (raw) => {
  const source = /** @type {Record<string, unknown>} */ (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {});
  /** @type {CustomFont[]} */
  const custom = [];
  for (const item of Array.isArray(source.custom) ? source.custom : []) {
    const name = String(item?.name ?? '').trim();
    const url = String(item?.url ?? '').trim();
    if (custom.length >= maxCustomFonts || customFontProblem(name, url) || custom.some((font) => font.name === name)) continue;
    custom.push({ name, url });
  }
  const chosen = (/** @type {unknown} */ value) => (typeof value === 'string' && fontStack(value, custom) ? value : '');
  return { body: chosen(source.body), heading: chosen(source.heading), custom };
};

/** The rules that make the added fonts available. Must come first in a stylesheet (@import). */
export const fontFaceCss = (/** @type {unknown} */ raw) => {
  const { custom } = normalizeThemeFonts(raw);
  const imports = custom.filter((font) => urlKind(font.url) === 'stylesheet').map((font) => `@import url("${font.url}");`);
  const faces = custom.filter((font) => urlKind(font.url) === 'file').map((font) => {
    const format = FORMATS[(FONT_FILE.exec(new URL(font.url, 'https://this.site').pathname)?.[1] || '').toLowerCase()];
    return `@font-face{font-family:'${font.name}';src:url("${font.url}") format('${format}');font-display:swap;}`;
  });
  return [...imports, ...faces].join('\n');
};

/** '' when no font is added or chosen. */
export const themeFontCss = (/** @type {unknown} */ raw) => {
  const fonts = normalizeThemeFonts(raw);
  const rules = [fontFaceCss(fonts)];
  const body = fontStack(fonts.body, fonts.custom);
  const heading = fontStack(fonts.heading, fonts.custom);
  // On body, not :root: the language setting writes --rwp-font-family on <html> itself.
  if (body) rules.push(`body{font-family:${body};}`);
  if (heading) rules.push(`h1,h2,h3,h4,h5,h6{font-family:${heading};}`);
  return rules.filter(Boolean).join('\n');
};
