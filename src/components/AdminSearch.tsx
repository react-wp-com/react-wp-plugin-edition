import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { client } from '../lib/db';
import type { AdminNavItem } from '../lib/adminNavigation';
import { collectScreenText, queryWords, searchScreens, textScore, type AdminHit } from '../lib/adminSearch';
import { flashElement, requestReveal } from '../lib/adminReveal';
import { rwp } from '../lib/rwp';
import { pageIdsMatchingTags } from '../lib/tags';
import { settingsCatalog, settingsTabs } from '../lib/settingsInfo';
import { settingsTabById } from '../lib/settingsInfo/tabs';
import { highlightParts, parseQuery, searchSettings } from '../lib/settingsInfo/search';
import styles from './settings/SettingsSearch.module.css';

interface AdminSearchProps {
  navigation: AdminNavItem[];
  onNavigate: (section: string, subsection?: string) => void;
  /** Opens a page or post in the editor. */
  onOpenPage?: (id: string | number) => void;
}

interface PageRow { id: string | number; title: string; slug: string; status: string | null; is_post: boolean; is_site_template?: boolean | null }
interface MediaRow { id: string; title: string | null; alt_text: string | null; url: string; file_name: string | null; mime_type: string | null }
interface CategoryRow { id: string; name: string; slug: string }
interface Remote { query: string; pages: PageRow[]; media: MediaRow[]; categories: CategoryRow[]; tags: CategoryRow[] }

const snippet = (text: string, length = 150) => (text.length > length ? `${text.slice(0, length - 3).trimEnd()}…` : text);
/** % and _ are ilike wildcards; a person typing them means the characters. */
const likePattern = (value: string) => `%${value.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
const isImage = (item: MediaRow) => /^image\//i.test(item.mime_type || '') || /\.(png|jpe?g|gif|webp|avif|svg)(\?|$)/i.test(item.url);

type Rows<T> = Promise<{ data: T[] | null }>;

async function searchContent(query: string, wants: { pages: boolean; media: boolean; categories: boolean }): Promise<Remote> {
  const pattern = likePattern(query);
  const safe = <T,>(promise: PromiseLike<{ data: T[] | null; error?: unknown }>): Rows<T> =>
    Promise.resolve(promise).then((result) => ({ data: result.error ? null : result.data })).catch(() => ({ data: null }));
  const pageSelect = 'id,title,slug,status,is_post,is_site_template';
  // Posts and pages are also found by their tags.
  const taggedIds = wants.pages ? await pageIdsMatchingTags(query).catch(() => []) : [];
  const [byTitle, bySlug, byMediaTitle, byAlt, byFile, categories, tagNames, tagSlugs, byTag] = await Promise.all([
    wants.pages ? safe<PageRow>(client.from('pages').select(pageSelect).ilike('title', pattern).order('updated_at', { ascending: false }).limit(8)) : { data: [] },
    wants.pages ? safe<PageRow>(client.from('pages').select(pageSelect).ilike('slug', pattern).limit(8)) : { data: [] },
    wants.media ? safe<MediaRow>(client.from('media').select('id,title,alt_text,url,file_name,mime_type').ilike('title', pattern).limit(6)) : { data: [] },
    wants.media ? safe<MediaRow>(client.from('media').select('id,title,alt_text,url,file_name,mime_type').ilike('alt_text', pattern).limit(6)) : { data: [] },
    wants.media ? safe<MediaRow>(client.from('media').select('id,title,alt_text,url,file_name,mime_type').ilike('file_name', pattern).limit(6)) : { data: [] },
    wants.categories ? safe<CategoryRow>(client.from('categories').select('id,name,slug').ilike('name', pattern).limit(6)) : { data: [] },
    wants.pages ? safe<CategoryRow>(client.from('rwp_terms').select('id,name,slug').eq('taxonomy', 'post_tag').ilike('name', pattern).limit(6)) : { data: [] },
    wants.pages ? safe<CategoryRow>(client.from('rwp_terms').select('id,name,slug').eq('taxonomy', 'post_tag').ilike('slug', pattern).limit(6)) : { data: [] },
    taggedIds.length ? safe<PageRow>(client.from('pages').select(pageSelect).in('id', taggedIds).limit(8)) : { data: [] },
  ]);
  const unique = <T extends { id: string | number }>(...lists: Array<T[] | null>) => {
    const map = new Map<string | number, T>();
    lists.forEach((list) => (list || []).forEach((row) => { if (!map.has(row.id)) map.set(row.id, row); }));
    return [...map.values()];
  };
  return {
    query,
    // Site templates (header, footer, 404…) are not content; trashed items are not offered.
    pages: unique<PageRow>(byTitle.data, bySlug.data, byTag.data).filter((row) => !row.is_site_template && row.status !== 'trash').slice(0, 8),
    media: unique<MediaRow>(byMediaTitle.data, byAlt.data, byFile.data).slice(0, 6),
    categories: categories.data || [],
    tags: unique<CategoryRow>(tagNames.data, tagSlugs.data).slice(0, 6),
  };
}

/**
 * The search box at the top of every admin screen. It looks through the Settings catalogue (names, explanations,
 * how-to text), every menu screen and tab (core and plugin pages), the installed plugins, pages and posts, the
 * media library, categories, and the text of the screen being shown, and opens whatever is chosen.
 */
export default function AdminSearch({ navigation, onNavigate, onOpenPage }: AdminSearchProps) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [remote, setRemote] = useState<Remote | null>(null);
  const [searching, setSearching] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const listId = useId();
  const trimmed = query.trim();

  const has = (section: string, sub?: string) => {
    const item = navigation.find((entry) => entry.id === section);
    return Boolean(item) && (!sub || Boolean(item!.submenu?.some((entry) => entry.id === sub)));
  };
  const wants = { pages: has('content'), media: has('media'), categories: has('content', 'categories') };

  // Pages, media and categories live in the database: one debounced request set per pause in typing.
  useEffect(() => {
    if (trimmed.length < 2) {
      setRemote(null);
      setSearching(false);
      return undefined;
    }
    let current = true;
    setSearching(true);
    const timer = window.setTimeout(() => {
      void searchContent(trimmed, wants).then((result) => {
        if (!current) return;
        setRemote(result);
        setSearching(false);
      });
    }, 250);
    return () => { current = false; window.clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trimmed, wants.pages, wants.media, wants.categories]);

  const terms = useMemo(() => parseQuery(trimmed), [trimmed]);

  const hits = useMemo<AdminHit[]>(() => {
    if (!trimmed) return [];
    const words = queryWords(trimmed);
    const out: AdminHit[] = [];

    // 1. Settings: the catalogue, limited to the screens this role can open.
    if (has('settings')) {
      const allowed = new Set((navigation.find((item) => item.id === 'settings')?.submenu || []).map((sub) => sub.id));
      const found = searchSettings(trimmed, { tabs: settingsTabs.filter((tab) => allowed.has(tab.id)), entries: settingsCatalog, limit: 8 });
      found.settings.forEach((hit) => out.push({
        key: `setting:${hit.entry.id}`,
        group: 'Settings',
        title: hit.entry.label,
        path: `Settings → ${hit.tab.label} → ${hit.entry.group}`,
        snippet: snippet(hit.entry.summary.replace(/`/g, '')),
        run: () => {
          onNavigate('settings', hit.entry.tab);
          requestReveal(hit.entry.id);
        },
      }));
    }

    // 2. Screens and tabs: every sidebar entry and submenu, plugins included.
    searchScreens(navigation, words, (section, sub) => (section === 'settings' && sub ? settingsTabById(sub)?.description || '' : ''))
      .slice(0, 8)
      .forEach((hit) => out.push({
        key: `screen:${hit.section}:${hit.subsection || ''}`,
        group: 'Screens & tabs',
        title: hit.title,
        path: hit.path,
        snippet: snippet(hit.snippet),
        run: () => onNavigate(hit.section, hit.subsection),
      }));

    // 3. Installed plugins.
    if (has('plugins')) {
      rwp.getPlugins()
        .map((plugin) => ({ plugin, score: Math.max(textScore(plugin.name, words), textScore(plugin.description || '', words) * 0.5) }))
        .filter((row) => row.score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, 5)
        .forEach(({ plugin }) => out.push({
          key: `plugin:${plugin.id}`,
          group: 'Plugins',
          title: plugin.name,
          path: `Plugins → Installed · ${plugin.active ? 'active' : 'inactive'} · v${plugin.version}`,
          snippet: snippet(plugin.description || ''),
          run: () => onNavigate('plugins', 'installed'),
        }));
    }

    // 4. Pages, posts, media and categories (from the database; empty until the request returns).
    if (remote && remote.query === trimmed) {
      remote.pages.forEach((row) => out.push({
        key: `page:${row.id}`,
        group: 'Pages & posts',
        title: row.title || '(no title)',
        path: `${row.is_post ? 'Post' : 'Page'} · ${row.status || 'draft'} · /${row.slug}`,
        run: () => (onOpenPage ? onOpenPage(row.id) : onNavigate('content', 'all')),
      }));
      remote.categories.forEach((row) => out.push({
        key: `category:${row.id}`,
        group: 'Categories',
        title: row.name,
        path: `Pages & Posts → Categories · /category/${row.slug}`,
        run: () => onNavigate('content', 'categories'),
      }));
      remote.tags.forEach((row) => out.push({
        key: `tag:${row.id}`,
        group: 'Tags',
        title: row.name,
        path: `Pages & Posts → Tags · /tag/${row.slug}`,
        run: () => onNavigate('content', has('content', 'tags') ? 'tags' : 'all'),
      }));
      remote.media.forEach((row) => out.push({
        key: `media:${row.id}`,
        group: 'Media',
        title: row.title || row.file_name || row.url.split('/').pop() || 'Media file',
        path: `Media → Library${row.file_name ? ` · ${row.file_name}` : ''}`,
        snippet: row.alt_text ? `Alt text: ${snippet(row.alt_text, 110)}` : undefined,
        thumb: isImage(row) ? row.url : undefined,
        run: () => onNavigate('media', 'library'),
      }));
    }

    // 5. Whatever the screen on display says: the plugin settings and tabs no catalogue lists.
    const known = new Set(out.map((hit) => hit.title.toLowerCase()));
    collectScreenText(document.querySelector('.rwp-admin-screen'))
      .map((item) => ({ item, score: textScore(item.text, words) }))
      .filter((row) => row.score > 0 && !known.has(row.item.text.toLowerCase()))
      .sort((a, b) => b.score - a.score)
      .slice(0, 6)
      .forEach(({ item }, index) => out.push({
        key: `here:${index}:${item.text}`,
        group: 'On this screen',
        title: snippet(item.text, 90),
        path: 'Shown on the current screen',
        run: () => flashElement(item.element),
      }));

    return out;
    // `navigation` changes with the role only; the screen text is read when the query changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trimmed, remote, navigation]);

  const showPanel = open && trimmed.length > 0;

  const choose = (hit: AdminHit | undefined) => {
    if (!hit) return;
    setOpen(false);
    setQuery('');
    hit.run();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setOpen(true);
      setActive((current) => Math.min(hits.length - 1, current + 1));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActive((current) => Math.max(0, current - 1));
    } else if (event.key === 'Enter') {
      if (showPanel && hits.length) { event.preventDefault(); choose(hits[active] || hits[0]); }
    } else if (event.key === 'Escape') {
      if (query) setQuery('');
      setOpen(false);
    }
  };

  const optionId = (index: number) => `${listId}-${index}`;
  const marked = (text: string) => highlightParts(text, terms).map((part, index) => (part.hit ? <mark key={index}>{part.text}</mark> : part.text));

  return (
    <div className={styles.wrap} role="search" ref={wrap}>
      <div className={styles.field}>
        <span className={styles.glass} aria-hidden="true">🔎</span>
        <input
          ref={input}
          className={styles.input}
          type="search"
          role="combobox"
          aria-label="Search the whole admin"
          aria-expanded={showPanel}
          aria-controls={showPanel ? listId : undefined}
          aria-autocomplete="list"
          aria-activedescendant={showPanel && hits.length ? optionId(active) : undefined}
          placeholder="Search the admin: settings, pages, posts, media, plugins, screens… e.g. “logo”, “password reset email”"
          autoComplete="off"
          value={query}
          onChange={(event) => { setQuery(event.target.value); setActive(0); setOpen(true); }}
          onFocus={() => setOpen(true)}
          onBlur={() => window.setTimeout(() => setOpen(false), 150)}
          onKeyDown={onKeyDown}
        />
        {query && <button type="button" className={styles.clear} onClick={() => { setQuery(''); input.current?.focus(); }}>Clear</button>}
      </div>

      {showPanel && (
        <ul id={listId} className={styles.panel} role="listbox" aria-label="Search results">
          {hits.length === 0 && (
            <li className={styles.empty} role="presentation">
              {searching ? 'Searching…' : `Nothing matches “${trimmed}”. Try fewer or simpler words, such as “email”, “cache”, “logo” or “language”.`}
            </li>
          )}
          {hits.map((hit, index) => (
            <li key={hit.key} role="presentation">
              {(index === 0 || hits[index - 1].group !== hit.group) && <span className={styles.group} role="presentation">{hit.group}</span>}
              <button
                type="button"
                id={optionId(index)}
                role="option"
                aria-selected={index === active}
                className={`${styles.option} ${index === active ? styles.optionActive : ''}`}
                onMouseEnter={() => setActive(index)}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => choose(hit)}
              >
                {hit.thumb && <img className={styles.thumb} src={hit.thumb} alt="" loading="lazy" />}
                <span className={styles.text}>
                  <span className={styles.name}>{marked(hit.title)}</span>
                  {hit.path && <span className={styles.path}>{hit.path}</span>}
                  {hit.snippet && <span className={styles.snippet}>{marked(hit.snippet)}</span>}
                </span>
              </button>
            </li>
          ))}
          {searching && hits.length > 0 && <li className={styles.empty} role="presentation">Still searching pages, posts and media…</li>}
        </ul>
      )}
      <p className={styles.hint}>Searches settings, screens and tabs, plugins, pages, posts, media and the text on this screen. Hover or tap the <strong>i</strong> beside any setting for how to use it.</p>
    </div>
  );
}
