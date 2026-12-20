/**
 * Renders real meta tags into the HTML response. Facebook, X, LinkedIn, WhatsApp and Slack
 * never execute JavaScript, so tags set by React alone would leave link previews blank.
 */

import { sanitizeTrackingHtml } from '../src/lib/scriptSanitizer.js';
import { fetchTags, tagAsPage } from './tagSeo.mjs';
import { themeColorCss } from '../src/lib/themeColors.js';
import { themeFontCss } from '../src/lib/themeFonts.js';
import { preloaderScriptTag } from '../src/lib/preloader.js';
import { buildSeoBody } from './seoContent.mjs';

// Kept in step with src/lib/platform.ts (a .ts file the server does not import).
const PLATFORM_NAME = 'React-WP';

const escapeHtml = (value) => String(value ?? '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&#39;');

const stripTags = (html) => String(html ?? '')
  .replace(/<[^>]*>/g, ' ')
  .replace(/\s+/g, ' ')
  .trim();

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", apos: "'", nbsp: ' ' };

// For a description made from page content: no shortcodes, and entities decoded, or `&amp;` is escaped a
// second time and shows as "&amp;" in search results. The result is always escaped again when written.
const truncate = (text, words) => {
  const plain = stripTags(text)
    .replace(/\[\/?rwp[\w-]*[^\]]*\]/gi, ' ')
    .replace(/&(amp|lt|gt|quot|#39|apos|nbsp);/g, (_match, name) => ENTITIES[name]);
  const parts = plain.split(/\s+/).filter(Boolean);
  return parts.length <= words ? parts.join(' ') : `${parts.slice(0, words).join(' ')}…`;
};

const get = async (baseUrl, key, path) => {
  const response = await fetch(`${baseUrl.replace(/\/$/, '')}/rest/v1/${path}`, {
    headers: { apikey: key, Authorization: `Bearer ${key}` },
  });
  if (!response.ok) return null;
  return response.json();
};

const optionsMap = async (baseUrl, key) => {
  const rows = await get(baseUrl, key, 'options?select=option_name,option_value&option_name=in.(site_title,site_tagline,site_description,site_icon,site_logo,menu_links,home_page_id,rwp_app_settings,rwp_preloader,cookie_consent_enabled,cookie_consent_scripts_category)');
  return (rows || []).reduce((result, row) => {
    result[row.option_name] = row.option_value;
    return result;
  }, {});
};

const readAppSettings = (value) => {
  try {
    const parsed = JSON.parse(value || '{}');
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
};

/** The site-wide values `buildSeoTags` needs, for a caller that renders many pages (`vercelSeo.mjs`). */
export async function readSeoSettings(config, fetchImpl = globalThis.fetch) {
  const key = config.supabasePublishableKey;
  const response = await fetchImpl(`${config.supabaseUrl.replace(/\/$/, '')}/rest/v1/options?select=option_name,option_value&option_name=in.(site_title,site_tagline,site_description,site_icon,site_logo,menu_links,home_page_id,rwp_app_settings)`, {
    headers: { apikey: key, Authorization: `Bearer ${key}` },
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error(`options returned HTTP ${response.status}`);
  const options = Object.fromEntries((await response.json()).map((row) => [row.option_name, row.option_value]));
  return { options, app: readAppSettings(options.rwp_app_settings) };
}

/**
 * The admin and the page builder get no SEO tags or tracking scripts, but they still need the
 * site title: without it the tab shows index.html's placeholder until the app replaces it.
 */
export async function renderEditorInjections(config) {
  const empty = { head: '', bodyStart: '' };
  if (!config?.supabaseUrl || !config?.supabasePublishableKey) return empty;
  try {
    const rows = await get(config.supabaseUrl, config.supabasePublishableKey, 'options?select=option_name,option_value&option_name=in.(site_title,rwp_preloader)');
    if (!Array.isArray(rows)) return empty;
    const values = Object.fromEntries(rows.map((row) => [row.option_name, row.option_value]));
    // Settings → Loading Screen, so the admin's own loading screen is right on the first paint too.
    const head = [values.site_title ? `<title>${escapeHtml(values.site_title)}</title>` : '', preloaderScriptTag(values.rwp_preloader)].filter(Boolean).join('\n    ');
    return { head, bodyStart: '' };
  } catch {
    return empty;
  }
}

/**
 * Everything written into the HTML response for a public path: SEO tags for <head>, and the
 * tracking snippets from App Settings → SEO. Scripts are written here rather than by React so
 * tag managers load before the app, and the <meta name="rwp-scripts"> marker tells the browser
 * not to inject them a second time. Any failure degrades to an unadorned page, never a 500.
 *
 * The Theme Editor's CSS, <head> code and footer scripts go in `headEnd` (just before </head>,
 * so the CSS comes after the app's stylesheet and wins at equal specificity) and `bodyEnd`.
 * <meta name="rwp-theme"> tells applyThemeDocument not to inject the scripts again.
 */
export async function renderDocumentInjections(pathname, origin, config) {
  const empty = { head: '', bodyStart: '', headEnd: '', bodyEnd: '' };
  if (!config?.supabaseUrl || !config?.supabasePublishableKey) return empty;
  try {
    const [options, theme] = await Promise.all([
      optionsMap(config.supabaseUrl, config.supabasePublishableKey),
      readTheme(config.supabaseUrl, config.supabasePublishableKey),
    ]);
    const app = readAppSettings(options.rwp_app_settings);
    const { tags: seoTags, body: seoBody } = await renderSeoTags(pathname, origin, config, options, app);
    // Settings → Cookies & Privacy: when the banner is on and the tags wait for a yes, they are left out
    // of the HTML and no marker is written, so the browser injects them once the visitor allows them
    // (App.tsx). Written here they would run before anyone had been asked.
    const gated = !/^(false|0|off|no)$/i.test(String(options.cookie_consent_enabled ?? 'true').trim())
      && ['preferences', 'analytics', 'marketing'].includes(String(options.cookie_consent_scripts_category ?? 'analytics').trim());
    const headScripts = gated ? '' : sanitizeTrackingHtml(app.seo?.header_script || '').html;
    const bodyScripts = gated ? '' : sanitizeTrackingHtml(app.seo?.body_script || '').html;
    return {
      // Settings → Loading Screen: read by the overlay script in index.html before the first paint.
      head: [seoTags, gated ? '' : '<meta name="rwp-scripts" content="server">', preloaderScriptTag(options.rwp_preloader), headScripts].filter(Boolean).join('\n    '),
      bodyStart: bodyScripts,
      // The page's title, featured image and text, inside the empty app root (server/seoContent.mjs).
      rootContent: seoBody,
      ...renderTheme(theme),
    };
  } catch {
    return empty;
  }
}

// null when the schema has not been applied or the request failed; the browser then injects nothing
// itself either, because there is nothing saved to inject.
const readTheme = async (baseUrl, key) => {
  try {
    const rows = await get(baseUrl, key, 'theme_settings?select=custom_header_code,custom_footer_code,custom_css,custom_comments_css,layout_structure&limit=1');
    return Array.isArray(rows) ? rows[0] || null : null;
  } catch {
    return null;
  }
};

/** Mirrors themeStylesheet and applyThemeDocument in the app. */
const renderTheme = (theme) => {
  if (!theme) return { headEnd: '', bodyEnd: '' };
  const css = [themeFontCss(theme.layout_structure?.fonts), themeColorCss(theme.layout_structure?.colors), theme.custom_css, theme.custom_comments_css].filter((part) => String(part || '').trim()).join('\n\n');
  // "</style" would end the element early and turn the rest of the CSS into page markup.
  const style = css ? `<style id="rwp-theme-css">${css.replace(/<\/(style)/gi, '<\\/$1')}</style>` : '';
  return {
    headEnd: ['<meta name="rwp-theme" content="server">', style, sanitizeTrackingHtml(theme.custom_header_code || '').html].filter(Boolean).join('\n    '),
    bodyEnd: sanitizeTrackingHtml(theme.custom_footer_code || '').html,
  };
};

/**
 * Builds the SEO block for a request path. Returns an empty string on any failure so a
 * slow or unreachable database degrades to an unadorned page rather than a 500.
 */
async function renderSeoTags(pathname, origin, config, options, app) {
  const { supabaseUrl: baseUrl, supabasePublishableKey: key } = config;
  const none = { tags: '', body: '' };

  try {
    const slug = pathname.replace(/^\/+|\/+$/g, '').replace(/^(posts|pages)\//, '');
    let page = null;
    const categorySlug = /^category\/([^/]+)$/.exec(slug)?.[1];
    const pluginSlug = /^plugins\/([^/]+)$/.exec(slug)?.[1];
    const tagPath = /^tag\/([^/]+)$/.exec(slug)?.[1];
    if (categorySlug) {
      const rows = await get(baseUrl, key, `categories?slug=eq.${encodeURIComponent(decodeURIComponent(categorySlug))}&select=name,slug,description&limit=1`);
      if (rows?.[0]) page = categoryAsPage(rows[0], options);
    } else if (tagPath) {
      const [tag] = await fetchTags((path) => get(baseUrl, key, path), decodeURIComponent(tagPath));
      if (tag) page = tagAsPage(tag, options);
    } else if (pluginSlug) {
      // A marketplace plugin's own page (RWP Plugin Marketplace). Only approved listings are readable with this key.
      const rows = await get(baseUrl, key, `rwp_plugins?slug=eq.${encodeURIComponent(decodeURIComponent(pluginSlug))}&status=eq.approved&${PLUGIN_COLUMNS}&limit=1`).catch(() => null);
      if (rows?.[0]) page = pluginAsPage(rows[0], options);
    } else if (slug) {
      const rows = await get(baseUrl, key, `pages?slug=eq.${encodeURIComponent(slug)}&status=eq.published&limit=1`);
      page = rows?.[0] || null;
    } else if (options.home_page_id) {
      const rows = await get(baseUrl, key, `pages?id=eq.${encodeURIComponent(options.home_page_id)}&status=eq.published&limit=1`);
      page = rows?.[0] || null;
    }

    // The alt text of the featured (social) image lives in the media library, keyed by its address.
    let image = null;
    if (page?.og_image && /^https?:\/\//i.test(page.og_image)) {
      const found = await get(baseUrl, key, `media?url=eq.${encodeURIComponent(page.og_image)}&select=alt_text,width,height&limit=1`).catch(() => null);
      image = found?.[0] || null;
    }
    // A post's category: the breadcrumb and its structured data name it.
    let postCategory = null;
    if (page?.category_id) {
      const found = await get(baseUrl, key, `categories?id=eq.${encodeURIComponent(page.category_id)}&select=name,slug&limit=1`).catch(() => null);
      postCategory = found?.[0] || null;
    }
    return {
      tags: buildSeoTags({ page, slug, origin, options, app, category: postCategory }),
      body: page && !page.noindex ? buildSeoBody({ page, image, site: { title: options.site_title, menu: options.menu_links, category: postCategory } }) : '',
    };
  } catch {
    return none;
  }
}

/** A title longer than this is cut short in search results. */
export const TITLE_MAX = 60;

/** "Title — Site", or just the title when adding the site name would pass what a search result shows. */
export const withSiteTitle = (title, siteTitle) => {
  const full = `${title} — ${siteTitle}`;
  return full.length > TITLE_MAX ? String(title) : full;
};

/** The columns of a marketplace plugin that its tags and text are written from (a PostgREST `select`). */
export const PLUGIN_COLUMNS = 'select=slug,title,description,category,long_description,icon_url,banner_url,created_at,updated_at';

/**
 * A marketplace plugin's page (`/plugins/<slug>`) described the way `buildSeoTags` and `buildSeoBody` read a page: a title that says
 * what it is, its short description (and its long one, which the body cleans), so a crawler that does not run JavaScript sees both.
 */
export const pluginAsPage = (plugin, options) => {
  const siteTitle = options.site_title || 'React-WP';
  const kind = String(plugin.category || 'utility');
  const description = String(plugin.description || '').trim() || `${plugin.title} is a ${kind} plugin for ${siteTitle}.`;
  return {
    title: plugin.title,
    seo_title: [`${plugin.title}: ${siteTitle} plugin for ${kind}`, `${plugin.title} — ${siteTitle}`].find((text) => text.length <= TITLE_MAX) || plugin.title,
    meta_description: description,
    content: `<p>${escapeHtml(description)}</p>${plugin.long_description || ''}`,
    og_image: plugin.banner_url || plugin.icon_url || '',
    created_at: plugin.created_at,
    updated_at: plugin.updated_at,
  };
};

/** A category archive described the way `buildSeoTags` reads a page. */
export const categoryAsPage = (category, options) => ({
  title: category.name,
  meta_description: category.description?.trim() || `Posts in ${category.name} on ${options.site_title || 'React-WP'}.`,
});

/** The meta tags for one page (`page` null: an address with no page of its own). `slug` '' is the homepage. */
export function buildSeoTags({ page, slug, origin, options, app, category = null }) {
  const siteTitle = options.site_title || 'React-WP';
  const tagline = options.site_tagline || options.site_description || '';
  const cleanOrigin = origin.replace(/\/$/, '');
  const title = page?.seo_title?.trim()
    || (page?.title ? withSiteTitle(page.title, siteTitle) : siteTitle);
  const description = page?.meta_description?.trim()
    || page?.excerpt?.trim()
    || (page?.content ? truncate(page.content, 30) : tagline);
  const canonical = page?.canonical_url?.trim()
    || (slug ? `${cleanOrigin}/${slug}` : cleanOrigin);
  const image = page?.og_image?.trim() || options.site_icon || '';
  const keywords = app.seo?.meta_keywords_enabled === true ? page?.meta_keywords?.trim() || '' : '';
  // Settings → Site → Site icon. Google reads the <link rel="icon"> and the Organization logo from the HTML,
  // not from the app, so they are written here. A relative address is made absolute.
  const iconRaw = String(options.site_icon || options.site_logo || '').trim();
  const icon = /^https?:\/\//i.test(iconRaw) ? iconRaw : iconRaw.startsWith('/') && !iconRaw.startsWith('//') ? `${cleanOrigin}${iconRaw}` : '';
  const jsonLd = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'WebSite', '@id': `${cleanOrigin}/#website`, url: `${cleanOrigin}/`, name: siteTitle,
        ...(tagline ? { description: tagline } : {}),
        publisher: { '@id': `${cleanOrigin}/#organization` },
      },
      {
        '@type': 'Organization', '@id': `${cleanOrigin}/#organization`, name: siteTitle, url: `${cleanOrigin}/`,
        ...(icon ? { logo: { '@type': 'ImageObject', url: icon, contentUrl: icon } } : {}),
      },
      // Home › Category › Page, the same trail the visible breadcrumb shows (server/seoContent.mjs).
      ...(page?.title && slug ? [{
        '@type': 'BreadcrumbList', '@id': `${canonical}#breadcrumb`,
        itemListElement: [
          { name: siteTitle, item: `${cleanOrigin}/` },
          ...(category?.slug && category?.name ? [{ name: category.name, item: `${cleanOrigin}/category/${encodeURIComponent(category.slug)}` }] : []),
          { name: page.title, item: canonical },
        ].map((entry, index) => ({ '@type': 'ListItem', position: index + 1, ...entry })),
      }] : []),
      ...(page?.title && slug ? [{
        '@type': page.is_post ? 'BlogPosting' : 'WebPage', '@id': `${canonical}#page`, url: canonical, name: title,
        headline: page.title, isPartOf: { '@id': `${cleanOrigin}/#website` },
        ...(page.og_image ? { image: page.og_image } : {}),
        ...(page.created_at ? { datePublished: page.created_at } : {}),
        ...(page.updated_at ? { dateModified: page.updated_at } : {}),
        ...(page.is_post ? { publisher: { '@id': `${cleanOrigin}/#organization` } } : {}),
      }] : []),
    ],
  };

  return [
    icon && `<link rel="icon" href="${escapeHtml(icon)}">`,
    icon && `<link rel="apple-touch-icon" href="${escapeHtml(icon)}">`,
    // "<" is written as \u003c so a page title cannot close the script element.
    `<script type="application/ld+json">${JSON.stringify(jsonLd).replace(/</g, '\\u003c')}</script>`,
    `<title>${escapeHtml(title)}</title>`,
    // Names the software, as WordPress does: a plain, true statement that search engines and site-survey tools read.
    `<meta name="generator" content="${escapeHtml(PLATFORM_NAME)}">`,
    description && `<meta name="description" content="${escapeHtml(description)}">`,
    keywords && `<meta name="keywords" content="${escapeHtml(keywords)}">`,
    page?.noindex
      // A thin tag page stays out of results but its links are still followed.
      ? `<meta name="robots" content="noindex, ${page.follow ? 'follow' : 'nofollow'}">`
      // Allows large image previews and full snippets in results and Discover.
      : '<meta name="robots" content="index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1">',
    // The featured image is usually the largest thing on screen: start fetching it before the app runs.
    !page?.noindex && /^(?:https?:\/\/|\/(?!\/))[^\s"'<>\\]+$/i.test(page?.og_image || '') && `<link rel="preload" as="image" href="${escapeHtml(page.og_image)}" fetchpriority="high">`,
    `<link rel="canonical" href="${escapeHtml(canonical)}">`,
    `<meta property="og:site_name" content="${escapeHtml(siteTitle)}">`,
    `<meta property="og:title" content="${escapeHtml(page?.og_title?.trim() || title)}">`,
    description && `<meta property="og:description" content="${escapeHtml(page?.og_description?.trim() || description)}">`,
    `<meta property="og:type" content="${page?.is_post ? 'article' : 'website'}">`,
    `<meta property="og:url" content="${escapeHtml(canonical)}">`,
    image && `<meta property="og:image" content="${escapeHtml(image)}">`,
    `<meta name="twitter:card" content="${escapeHtml(page?.twitter_card || 'summary_large_image')}">`,
    image && `<meta name="twitter:image" content="${escapeHtml(image)}">`,
  ].filter(Boolean).join('\n    ');
}
