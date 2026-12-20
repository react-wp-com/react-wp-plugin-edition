/**
 * What search engines are told about tag pages (/tag/:slug), shared by the Node server's HTML, the
 * sitemap and the Vercel build. A tag counts its published, indexable posts and pages plus the
 * published shop products whose tag has the same slug.
 */

/** A tag page listing fewer items than this is thin content: not indexed, not in the sitemap. */
export const TAG_INDEX_MINIMUM = 3;

/** `get(path)` answers a REST path's rows. A missing table (no shop) just counts nothing. */
export async function fetchTags(get, slug = '') {
  const rows = (path) => get(path).then((data) => (Array.isArray(data) ? data : [])).catch(() => []);
  const named = (list) => list.filter((row) => typeof row?.name === 'string' && typeof row.slug === 'string');
  const only = slug ? `&slug=eq.${encodeURIComponent(slug)}` : '';
  const [terms, shopTags] = (await Promise.all([
    // `*`: naming `noindex` would fail on a database that does not have the column yet.
    rows(`rwp_terms?taxonomy=eq.post_tag&select=*${only}&limit=2000`),
    rows(`shop_tags?select=id,name,slug,description${only}&limit=2000`),
  ])).map(named);
  if (!terms.length && !shopTags.length) return [];

  const narrowed = (column, list) => (slug ? `&${column}=in.(${list.map((row) => row.id).join(',')})` : '');
  const [links, productLinks] = await Promise.all([
    terms.length ? rows(`rwp_term_relationships?select=term_id,object_id${narrowed('term_id', terms)}&limit=10000`) : [],
    shopTags.length ? rows(`shop_product_tags?select=tag_id,product_id${narrowed('tag_id', shopTags)}&limit=10000`) : [],
  ]);
  const [pages, products] = await Promise.all([
    links.length ? rows('pages?select=id,noindex&status=eq.published&limit=10000') : [],
    productLinks.length ? rows('shop_products?select=id&status=eq.publish&limit=10000') : [],
  ]);
  const openPages = new Set(pages.filter((row) => row.noindex !== true).map((row) => row.id));
  const openProducts = new Set(products.map((row) => row.id));

  const tags = new Map();
  const add = (list, linkRows, key, item, open) => {
    for (const tag of list) {
      const entry = tags.get(tag.slug) || { slug: tag.slug, name: tag.name, description: '', count: 0 };
      entry.description ||= String(tag.description || '').trim();
      if (tag.noindex === true) entry.noindex = true;
      entry.count += linkRows.filter((link) => link[key] === tag.id && open.has(link[item])).length;
      tags.set(tag.slug, entry);
    }
  };
  add(terms, links, 'term_id', 'object_id', openPages);
  add(shopTags, productLinks, 'tag_id', 'product_id', openProducts);
  return [...tags.values()];
}

/** Listed for search engines: enough items, and not switched off under Pages & Posts → Tags. */
export const isTagIndexed = (tag) => tag.count >= TAG_INDEX_MINIMUM && !tag.noindex;

export const tagAsPage = (tag, options) => ({
  title: tag.name,
  meta_description: tag.description || `Everything tagged ${tag.name} on ${options.site_title || 'React-WP'}.`,
  ...(isTagIndexed(tag) ? {} : { noindex: true, follow: true }),
});
