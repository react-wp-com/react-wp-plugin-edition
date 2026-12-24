import { useEffect, useState } from 'react';
import { describeDbError, client } from '../lib/db';
import { resolveExcerpt } from '../lib/excerpt';
import type { RwpArchive } from '../lib/rwp';
import { applyDocumentTitle, loadSettings } from '../lib/settings';
import { translateTerm } from '../lib/translations';
import { doAction } from '../core/hooks';
import { rwp_set_queried_object } from '../lib/rwp-api/query';
import { useTranslation } from '../context/I18nContext';
import PublicChrome from './PublicChrome';
import SiteTemplate from './SiteTemplate';
import LiveSearch from './LiveSearch';
import EngagementBar from './engagement/EngagementBar';
import FollowButton from './engagement/FollowButton';
import { markAppReady } from '../lib/seoShell';
import { cardImageUrl, withCardImage } from '../lib/postCardImage';
import type { TaggedProduct } from '../lib/tags';
import styles from './PublicHome.module.css';

interface ArchivePost { id: number; title: string; slug: string; excerpt: string | null; content: string | null; created_at: string; og_image?: string | null; featured_image_alt?: string | null }

const monthName = (month: number) => new Date(2000, month - 1, 1).toLocaleString(undefined, { month: 'long' });

/** /search?s=, /category/:slug, /tag/:slug, /author/:id and /date/:year[/:month] as a route. Returns null for other paths. */
export function archiveFromPath(pathname: string, search: string): RwpArchive | null {
  const parts = pathname.split('/').filter(Boolean).map((part) => { try { return decodeURIComponent(part); } catch { return part; } });
  if (parts[0] === 'search' && parts.length === 1) return { kind: 'search', term: new URLSearchParams(search).get('s') || '' };
  if (parts[0] === 'category' && parts.length === 2) return { kind: 'category', slug: parts[1] };
  if (parts[0] === 'tag' && parts.length === 2) return { kind: 'tag', slug: parts[1] };
  if (parts[0] === 'author' && parts.length === 2) return { kind: 'author', id: parts[1] };
  if (parts[0] === 'date' && (parts.length === 2 || parts.length === 3)) {
    const year = Number(parts[1]);
    const month = parts[2] === undefined ? undefined : Number(parts[2]);
    if (!Number.isInteger(year) || year < 1000 || year > 9999) return null;
    if (month !== undefined && (!Number.isInteger(month) || month < 1 || month > 12)) return null;
    return { kind: 'date', year, month };
  }
  return null;
}

/** Most specific first: archive_category, then the shared archive. Search has its own template. */
export const archiveTemplateTypes = (archive: RwpArchive) =>
  archive.kind === 'search' ? ['search']
    // A tag lists posts, pages and products together, which the shared archive template cannot draw.
    : archive.kind === 'tag' ? ['archive_tag'] : [`archive_${archive.kind}`, 'archive'];

/** Used when no archive template is published: a plain, paginated list of matching posts. */
function DefaultArchive({ archive }: { archive: RwpArchive }) {
  const pageNumber = Math.max(1, Math.floor(Number(new URLSearchParams(window.location.search).get('paged')) || 1));
  const [state, setState] = useState<{ title: string; posts: ArchivePost[]; pages: number; error: string; loading: boolean }>({ title: '', posts: [], pages: 1, error: '', loading: true });
  // Category and author archives offer to follow what they list.
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const { locale, t } = useTranslation();
  // Tag and search results also list products; a tag has a description of its own.
  const [extra, setExtra] = useState<{ products: TaggedProduct[]; description: string; missing: boolean }>({ products: [], description: '', missing: false });

  const archiveKey = JSON.stringify(archive);
  useEffect(() => { if (!state.loading) markAppReady(); }, [state.loading]);
  useEffect(() => {
    let active = true;
    const archive = JSON.parse(archiveKey) as RwpArchive;
    // What is on screen, for rwp_is_search() / rwp_is_category() / rwp_is_archive().
    rwp_set_queried_object(archive.kind === 'search'
      ? { kind: 'search', search: archive.term }
      : { kind: 'archive', taxonomy: archive.kind === 'category' ? 'category' : archive.kind === 'tag' ? 'post_tag' : archive.kind, term: archive.kind === 'category' || archive.kind === 'tag' ? archive.slug : undefined });
    const load = async () => {
      const supabase = client;
      const settings = await loadSettings();
      const perPage = settings.posts_per_page;
      let title = '';
      // The archive's own conditions, applied to each attempt: withCardImage asks again without the image columns
      // on a database that lacks them.
      type Filter = (q: any) => any; // eslint-disable-line @typescript-eslint/no-explicit-any
      const filters: Filter[] = [];
      let found: { products: TaggedProduct[]; description: string; missing: boolean } = { products: [], description: '', missing: false };
      // Posts only, except on a tag or in a search by tag, where tagged pages are listed too.
      let taggedPages: number[] = [];
      if (archive.kind === 'search') {
        title = archive.term ? t('archive.searchResults', 'Search results for “{term}”', { term: archive.term }) : t('header.search', 'Search');
        const pattern = `%${archive.term.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
        if (archive.term.trim()) {
          const { pageIdsMatchingTags, productsMatchingTags } = await import('../lib/tags');
          const [ids, products] = await Promise.all([pageIdsMatchingTags(archive.term.trim()), productsMatchingTags(archive.term.trim())]);
          taggedPages = ids;
          found = { ...found, products };
        }
        if (taggedPages.length) {
          // PostgREST's or() takes the value quoted, so commas and brackets in the term stay text.
          const quoted = `"${pattern.replace(/[\\"]/g, (char) => `\\${char}`)}"`;
          filters.push((q) => q.or(`and(is_post.eq.true,title.ilike.${quoted}),id.in.(${taggedPages.join(',')})`));
        } else filters.push((q) => q.eq('is_post', true).ilike('title', pattern));
      } else if (archive.kind === 'tag') {
        const { pageIdsForTag, productsForTag, tagBySlug } = await import('../lib/tags');
        const [tag, shop] = await Promise.all([tagBySlug(archive.slug), productsForTag(archive.slug)]);
        const name = tag?.name || shop.name;
        title = name ? t('archive.tag', 'Tag: {name}', { name }) : t('archive.tagMissing', 'Tag not found');
        found = { products: shop.products, description: tag?.description || '', missing: !name };
        const ids = tag ? await pageIdsForTag(tag.id) : [];
        filters.push((q) => q.eq('is_site_template', false).in('id', ids.length ? ids : [-1]));
      } else if (archive.kind === 'category') {
        const { data: category } = await supabase.from('categories').select('id,name,slug').eq('slug', archive.slug).maybeSingle();
        if (active) setCategoryId(category?.id || null);
        // The name comes from Settings → Translations (category.<slug>.name) when one is saved.
        title = t('archive.category', 'Category: {name}', { name: category ? translateTerm('category', category) : archive.slug });
        const categoryFilter = category?.id || '00000000-0000-0000-0000-000000000000';
        filters.push((q) => q.eq('is_post', true).eq('category_id', categoryFilter));
      } else if (archive.kind === 'author') {
        const { data: names } = await supabase.rpc('builder_author_names', { p_ids: [archive.id] });
        title = t('archive.author', 'Posts by {name}', { name: (names as Array<{ display_name: string }> | null)?.[0]?.display_name || t('archive.thisAuthor', 'this author') });
        filters.push((q) => q.eq('is_post', true).eq('author_id', archive.id));
      } else {
        const from = new Date(Date.UTC(archive.year, (archive.month || 1) - 1, 1));
        const to = archive.month ? new Date(Date.UTC(archive.year, archive.month, 1)) : new Date(Date.UTC(archive.year + 1, 0, 1));
        title = archive.month ? `${monthName(archive.month)} ${archive.year}` : String(archive.year);
        filters.push((q) => q.eq('is_post', true).gte('created_at', from.toISOString()).lt('created_at', to.toISOString()));
      }
      const { data, error, count } = await withCardImage((extra) => filters.reduce(
        (q, apply) => apply(q),
        supabase.from('pages').select('id,title,slug,excerpt,content,created_at' + extra, { count: 'exact' })
          .eq('status', 'published').order('created_at', { ascending: false })
          .range((pageNumber - 1) * perPage, pageNumber * perPage - 1),
      ));
      if (!active) return;
      applyDocumentTitle(settings.site_title, title);
      setExtra(found);
      // A page past the end is a 416 from PostgREST (PGRST103): show it as empty.
      if (error && error.code !== 'PGRST103') {
        setState({ title, posts: [], pages: 1, error: `Could not load the posts: ${describeDbError(error)}`, loading: false });
        return;
      }
      if (archive.kind === 'search' && archive.term.trim() && pageNumber === 1 && !error && !data?.length && !found.products.length) doAction('rwp_search_empty', archive.term.trim());
      setState({ title, posts: (data || []) as ArchivePost[], pages: Math.max(1, Math.ceil((count || 0) / perPage)), error: '', loading: false });
    };
    load().catch((loadError: unknown) => active && setState((current) => ({ ...current, error: describeDbError(loadError), loading: false })));
    return () => { active = false; };
    // `locale`: the title is translated while loading, so a language switch loads it again.
  }, [archiveKey, pageNumber, locale, t]);

  const href = (page: number) => {
    const params = new URLSearchParams(window.location.search);
    if (page <= 1) params.delete('paged'); else params.set('paged', String(page));
    const query = params.toString();
    return `${window.location.pathname}${query ? `?${query}` : ''}`;
  };

  return (
    <main className={`${styles.container} rwp-archive`}>
      <section className={`${styles.feed} rwp-posts-feed`} aria-labelledby="archive-heading">
        <h1 id="archive-heading">{state.title}</h1>
        {archive.kind === 'category' && categoryId && <FollowButton targetType="category" targetId={categoryId} />}
        {extra.description && <p>{extra.description}</p>}
        {archive.kind === 'author' && <FollowButton targetType="user" targetId={archive.id} placement="auto" />}
        {archive.kind === 'search' && (
          <LiveSearch className="rwp-archive-search" buttonLabel="Search" />
        )}
        {state.loading && <p className={styles.muted} data-rwp-loading>Loading…</p>}
        {state.error && <div className={styles.error} role="alert"><p>{state.error}</p></div>}
        {!state.loading && !state.error && !state.posts.length && !extra.products.length && <p className={styles.muted}>{extra.missing ? 'No tag has this address.' : 'Nothing found.'}</p>}
        {!state.loading && extra.products.length > 0 && pageNumber === 1 && (
          <section aria-labelledby="tagged-products">
            <h2 id="tagged-products">Products</h2>
            <ul>{extra.products.map((product) => <li key={product.id}><a href={`/product/${product.slug}`}>{product.name}</a></li>)}</ul>
          </section>
        )}
        {state.posts.map((post) => (
          <article className={`${styles.postCard} rwp-post-card${cardImageUrl(post.og_image) ? ` ${styles.hasImage}` : ''}`} key={post.id}>
            {cardImageUrl(post.og_image) && (
              <a className={`${styles.postThumb} rwp-post-card-image`} href={`/${post.slug}`} aria-label={post.title}>
                <img src={cardImageUrl(post.og_image)} alt={post.featured_image_alt?.trim() || post.title} loading="lazy" decoding="async" />
              </a>
            )}
            <div className={styles.postBody}>
            <p className={styles.postMeta}>{new Date(post.created_at).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' })}</p>
            <h3><a href={`/${post.slug}`}>{post.title}</a></h3>
            <p>{resolveExcerpt({ excerpt: post.excerpt || '', content: post.content || '' }, 30)}</p>
            <EngagementBar compact context="archive" targetType="page" targetId={post.id} placement="auto" showSave={false} showFollow={false} />
            </div>
          </article>
        ))}
        {state.pages > 1 && (
          <nav className="rwpt-pagination" aria-label="Post pages">
            {pageNumber > 1 && <a href={href(pageNumber - 1)} rel="prev">← Newer posts</a>}
            {pageNumber < state.pages && <a href={href(pageNumber + 1)} rel="next">Older posts →</a>}
          </nav>
        )}
      </section>
    </main>
  );
}

export default function PublicArchive({ archive }: { archive: RwpArchive }) {
  // A published archive template draws itself; give it a moment, then the server's plain-HTML copy gives way.
  useEffect(() => {
    const timer = window.setTimeout(markAppReady, 1200);
    return () => window.clearTimeout(timer);
  }, []);
  return (
    <PublicChrome>
      <SiteTemplate types={archiveTemplateTypes(archive)} archive={archive} fallback={<DefaultArchive archive={archive} />} />
    </PublicChrome>
  );
}
