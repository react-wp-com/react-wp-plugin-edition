import { useEffect, useState, type FormEvent } from 'react';
import { readFormDraft, removeFormDraft, removeHistory, writeFormDraft } from '../lib/editorDrafts';
import { client } from '../lib/db';
import type { Category, Page } from '../lib/types';
import { canPublishPosts, type UserRole } from '../lib/roles';
import { defaultExcerptLength, makeExcerpt } from '../lib/excerpt';
import { loadSettings, type SiteSettings } from '../lib/settings';
import { appSettingsMigration, useAppSettings } from '../lib/appSettings';
import { rwp } from '../lib/rwp';
import { applyFilters } from '../core/hooks';
import { pageViewLink } from '../lib/contentBulk';
import { purgePageCacheQuietly } from '../lib/security';
import { filterPostData, firePostSaved, firePrePostUpdate, type PostRow } from '../lib/rwp-api/postEvents';
import ClassicEditor from './ClassicEditor';
import MediaManager from './MediaManager';
import SeoPanel, { type SeoPanelProps } from './SeoPanel';
import TagsInput from './TagsInput';
import { tagSlug, tagsOfPage } from '../lib/tags';
import { rwp_set_post_tags } from '../lib/rwp-api/terms';
import { RWP_Error } from '../lib/rwp-api/errors';
import styles from './PostEditor.module.css';

interface PageEditorProps {
  page?: Page | null;
  initialIsPost?: boolean;
  /** The row as saved (null when it could not be read back). The editor stays open on it. */
  onSaved: (saved: Page | null) => void;
  onCancel: () => void;
  role: UserRole;
}

const pageChromeMigration = 'supabase/schema.sql';

/** A new item's starting values, through WordPress's default_title, default_content and default_excerpt filters. */
const newContent = (isPost: boolean) => {
  const post = { post_type: isPost ? 'post' : 'page' };
  return {
    ...empty,
    is_post: isPost,
    title: applyFilters<string>('rwp_default_title', '', post),
    content: applyFilters<string>('rwp_default_content', '', post),
    excerpt: applyFilters<string>('rwp_default_excerpt', '', post),
  };
};

const slugify =(value: string) => value.toLowerCase().trim().replace(/[^\w\s-]/g, '').replace(/[\s_-]+/g, '-').replace(/^-+|-+$/g, '');
const empty = {
  title: '', slug: '', content: '', excerpt: '', status: 'draft', is_post: false,
  category_id: '', featured_category_id: '', posts_limit: 6, display_layout: 'grid',
  // All on for new content; each page can switch them off.
  layout: 'boxed', show_sidebar: true, show_header: true, show_footer: true, comments_open: true,
  seo_title: '', meta_description: '', focus_keyword: '', canonical_url: '', noindex: false,
  og_title: '', og_description: '', og_image: '', twitter_card: 'summary_large_image',
  meta_keywords: '',
  // "default": follow Appearance → Theme Editor → Sidebar.
  sidebar_side: 'default', sidebar_behavior: 'default', featured_image_alt: '',
};

const formFrom = (page: Page) => ({
  title: page.title, slug: page.slug, content: page.content || '', excerpt: page.excerpt || '',
  status: page.status === 'published' ? 'published' : 'draft', is_post: page.is_post,
  category_id: page.category_id || '', featured_category_id: page.featured_category_id || '',
  posts_limit: page.posts_limit || 6, display_layout: page.display_layout || 'grid',
  layout: page.layout || 'boxed', show_sidebar: Boolean(page.show_sidebar),
  // Rows from before the 20261002 migration have no such column: they always showed both.
  show_header: page.show_header !== false, show_footer: page.show_footer !== false,
  comments_open: page.comments_open !== false,
  seo_title: page.seo_title || '', meta_description: page.meta_description || '',
  focus_keyword: page.focus_keyword || '', canonical_url: page.canonical_url || '',
  noindex: Boolean(page.noindex), og_title: page.og_title || '',
  og_description: page.og_description || '', og_image: page.og_image || '',
  twitter_card: page.twitter_card || 'summary_large_image',
  meta_keywords: page.meta_keywords || '',
  sidebar_side: page.sidebar_side || 'default', sidebar_behavior: page.sidebar_behavior || 'default',
  featured_image_alt: page.featured_image_alt || '',
});

export default function PageEditor({ page, initialIsPost = false, onSaved, onCancel, role }: PageEditorProps) {
  const draftKey = page ? `content-${page.id}` : initialIsPost ? 'new-post' : 'new-page';
  const [restored, setRestored] = useState(() => readFormDraft<ReturnType<typeof newContent>>(draftKey));
  // The saved version (or the empty form); anything different from it is unsaved work.
  const [baseline, setBaseline] = useState(() => (page ? formFrom(page) : newContent(initialIsPost)));
  // Changed to rebuild the text editor after a discard.
  const [editorRun, setEditorRun] = useState(0);
  // Filled from the first render, so the editor's undo history never starts with an empty page.
  const [form, setForm] = useState(() => (restored ? { ...baseline, ...restored.form } : baseline));
  const [categories, setCategories] = useState<Category[]>([]);
  const [slugTouched, setSlugTouched] = useState(Boolean(page));
  const [excerptLength, setExcerptLength] = useState(defaultExcerptLength);
  const [excerptUnit, setExcerptUnit] = useState<SiteSettings['excerpt_unit']>('words');
  const [siteTitle, setSiteTitle] = useState('React-WP');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [picking, setPicking] = useState(false);
  const [notice, setNotice] = useState('');
  const { settings: appSettings } = useAppSettings();
  // Tags live in their own table, so they are loaded and saved beside the form. null: unchanged.
  const [savedTags, setSavedTags] = useState<string[]>([]);
  const [editedTags, setEditedTags] = useState<string[] | null>(null);
  const pageId = page?.id;
  useEffect(() => {
    if (pageId === undefined) return;
    void tagsOfPage(pageId).then((tags) => setSavedTags(tags.map((tag) => tag.name))).catch(() => {});
  }, [pageId]);

  useEffect(() => {
    loadSettings().then((settings) => {
      setExcerptLength(settings.excerpt_length);
      setExcerptUnit(settings.excerpt_unit);
      setSiteTitle(settings.site_title);
    }).catch(() => {});
  }, []);

  useEffect(() => {
    const saved = page ? formFrom(page) : newContent(initialIsPost);
    const draft = readFormDraft<typeof saved>(draftKey);
    setBaseline(saved);
    setForm(draft ? { ...saved, ...draft.form } : saved);
    setSlugTouched(Boolean(page));
    const supabase = client;
    void supabase.from('categories').select('*').order('name').then(({ data, error: queryError }) => {
      if (queryError) {
        setError(
          queryError.message.includes('public.categories') || queryError.message.includes('relation "categories"')
            ? 'The categories table is missing. Run supabase/schema.sql in the Supabase SQL Editor, then reload this page.'
            : queryError.message,
        );
      }
      else setCategories((data || []) as Category[]);
    });
  }, [draftKey, initialIsPost, page]);

  // Every change is kept in this browser until it is saved, so closing the page loses nothing.
  useEffect(() => {
    if (JSON.stringify(form) === JSON.stringify(baseline)) removeFormDraft(draftKey);
    else writeFormDraft(draftKey, form, page?.updated_at ?? '');
  }, [baseline, draftKey, form, page]);

  const discardDraft = () => {
    if (!window.confirm('Discard the unsaved changes and go back to the last saved version?')) return;
    removeFormDraft(draftKey);
    removeHistory(draftKey);
    setRestored(null);
    setForm(baseline);
    setSlugTouched(Boolean(page));
    setEditorRun((run) => run + 1);
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setLoading(true); setError(''); setNotice('');
    try {
      const title = form.title.trim();
      const slug = slugify(form.slug);
      if (!title || !slug || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) throw new Error('A valid title and slug are required.');
      if (form.status === 'published' && !canPublishPosts(role)) throw new Error('Your role cannot publish content.');
      const supabase = client;
      const { data: userData } = await supabase.auth.getUser();
      if (!userData.user) throw new Error('You must be signed in to save content.');
      const {
        meta_keywords: metaKeywords, show_header: showHeader, show_footer: showFooter,
        sidebar_side: sidebarSide, sidebar_behavior: sidebarBehavior, featured_image_alt: imageAlt, ...fields
      } = form;
      // The 20261214 columns: sent when the row has them or when something other than the default is chosen.
      const sidebarColumns: { sidebar_side?: string; sidebar_behavior?: string; featured_image_alt?: string | null } = {};
      const hasSidebarColumns = Boolean(page && 'sidebar_side' in page);
      if (hasSidebarColumns || sidebarSide !== 'default') sidebarColumns.sidebar_side = sidebarSide;
      if (hasSidebarColumns || sidebarBehavior !== 'default') sidebarColumns.sidebar_behavior = sidebarBehavior;
      if (hasSidebarColumns || imageAlt.trim()) sidebarColumns.featured_image_alt = imageAlt.trim() || null;
      // Same idea for the header/footer switches (the 20261002 migration): a database without
      // the columns only hears about them when one is switched off, and then says what to run.
      const chromeColumns: { show_header?: boolean; show_footer?: boolean } = {};
      const hasChromeColumns = Boolean(page && 'show_header' in page);
      if (hasChromeColumns || !showHeader) chromeColumns.show_header = showHeader;
      if (hasChromeColumns || !showFooter) chromeColumns.show_footer = showFooter;
      // Sent only when the field is in use, so saving still works on a database that predates
      // the meta_keywords column (the 20260920 migration).
      const keywordColumn: { meta_keywords?: string | null } = {};
      if (appSettings.seo.meta_keywords_enabled || Boolean(page && 'meta_keywords' in page)) {
        keywordColumn.meta_keywords = metaKeywords.trim() || null;
      }
      const payload = { ...fields, ...keywordColumn, ...chromeColumns, ...sidebarColumns, title, slug, content: form.content, excerpt: form.excerpt.trim(), category_id: form.is_post ? form.category_id || null : null, featured_category_id: form.featured_category_id || null, posts_limit: Math.max(1, Number(form.posts_limit) || 6), updated_at: new Date().toISOString(), author_id: userData.user.id };
      // WordPress's wp_insert_post_data: plugins may adjust the row before it is written.
      const writeData = filterPostData(payload, { id: page?.id ?? null, update: Boolean(page) });
      if (page) firePrePostUpdate(page.id, writeData);
      // .select('id'): the row id is needed for the save_post hooks, and an UPDATE that row level
      // security skipped answers with no error and no rows.
      const result = page
        ? await supabase.from('pages').update(writeData).eq('id', page.id).select('id')
        : await supabase.from('pages').insert(writeData).select('id');
      if (result.error) {
        if (result.error.message.includes('meta_keywords')) {
          throw new Error(`The pages table has no meta_keywords column yet, but meta keywords are enabled under Settings → SEO. Run ${appSettingsMigration} in the Supabase SQL Editor. (${result.error.message})`);
        }
        if (/sidebar_side|sidebar_behavior|featured_image_alt/.test(result.error.message)) {
          throw new Error(`The pages table has no sidebar_side / sidebar_behavior / featured_image_alt columns yet. Run ${pageChromeMigration} in the Supabase SQL Editor, then save again. (${result.error.message})`);
        }
        if (/show_header|show_footer/.test(result.error.message)) {
          throw new Error(`The pages table has no show_header / show_footer columns yet, so the header and footer cannot be hidden. Run ${pageChromeMigration} in the Supabase SQL Editor, then save again. (${result.error.message})`);
        }
        if (result.error.message.includes('public.pages') || result.error.message.includes('relation "pages"')) {
          throw new Error('The pages table is missing. Run supabase/schema.sql in the Supabase SQL Editor, then reload this page.');
        }
        throw new Error(result.error.code === '23505' ? 'That slug is already in use.' : result.error.message);
      }
      if (page && !((result.data as unknown[] | null)?.length)) {
        throw new Error('Nothing was saved: the database skipped this row. Editing content written by someone else needs the edit_others_posts capability.');
      }
      const newId = page?.id ?? (result.data as Array<{ id: number }> | null)?.[0]?.id;
      let tagPaths: string[] = [];
      if (editedTags && newId !== undefined) {
        const tagged = await rwp_set_post_tags(newId, editedTags);
        // The content is saved by now, so a refused tag is reported without undoing or repeating the save.
        if (tagged instanceof RWP_Error) window.alert(`The content was saved, but its tags were not: ${tagged.get_error_message()}`);
        else {
          tagPaths = [...new Set([...savedTags, ...editedTags])].map((name) => `/tag/${tagSlug(name)}`);
          setSavedTags(editedTags);
          setEditedTags(null);
        }
      }
      // The cached HTML for this page (and for the home page, which may list it) is now wrong.
      // Quiet on purpose: a stale cache entry that expires on its own is not a failed save.
      await purgePageCacheQuietly(['/', `/${slug}`, ...tagPaths, ...(page && page.slug !== slug ? [`/${page.slug}`] : [])]);
      const savedId = page?.id ?? (result.data as Array<{ id: number }> | null)?.[0]?.id;
      if (savedId !== undefined) {
        firePostSaved({
          id: savedId,
          post: { ...writeData, id: savedId, is_post: form.is_post } as PostRow,
          previous: (page as unknown as PostRow | undefined) ?? null,
          update: Boolean(page),
        });
      }
      removeFormDraft(draftKey);
      // A new item gets its own id now; its steps must not turn up in the next new one.
      if (!page) removeHistory(draftKey);
      setRestored(null);
      // Stay on this screen: read the row back (a new item now has an id) and hand it over.
      let saved: Page | null = null;
      if (savedId !== undefined) {
        const { data: row } = await supabase.from('pages').select('*').eq('id', savedId).maybeSingle();
        saved = (row as Page | null) ?? null;
      }
      setNotice(`Saved at ${new Date().toLocaleTimeString()}.`);
      onSaved(saved);
    } catch (saveError: unknown) { setError(saveError instanceof Error ? saveError.message : 'Unable to save content.'); }
    finally { setLoading(false); }
  };

  const field = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) =>
    setForm((current) => ({ ...current, [key]: value }));
  // SeoPanel edits ten of these fields and types its handler to exactly those. `field` above is
  // generic over the whole form, and the two signatures cannot be related (nor narrowed), so the
  // panel gets a writer of its own: the same one-field merge, typed to the fields the panel owns.
  const seoField: SeoPanelProps['onChange'] = (key, value) =>
    setForm((current) => ({ ...current, [key]: value }));
  return (
    <section className={styles.container} aria-labelledby="page-editor-heading">
      <button type="button" className={styles.backButton} onClick={onCancel}>← Back to content</button>
      <div className={styles.pageIntro}><h2 id="page-editor-heading">{page ? 'Edit content' : 'New content'}</h2><p>Create a static page or blog post from the same editor.</p>{page && (() => { const link = pageViewLink(page); return <a className={styles.secondaryButton} href={link.href} target="_blank" rel="noreferrer">👁 {link.label}</a>; })()}{page && rwp.getContentActions(page).map((action) => <a key={action.id} className={styles.secondaryButton} href={action.href(page)}>{action.label}</a>)}</div>
      {error && <div className={styles.error} role="alert">{error}</div>}
      {notice && <div className={styles.success} role="status">{notice}</div>}
      {restored && (
        <div className={styles.success} role="status">
          Unsaved changes from {new Date(restored.savedAt).toLocaleString()} were restored. They are not live until you save.
          {restored.base !== (page?.updated_at ?? '') && ' The saved version has changed since then, so saving will overwrite those newer changes.'}
          {' '}<button type="button" className={styles.secondaryButton} onClick={discardDraft}>Discard changes</button>
        </div>
      )}
      <form className={styles.form} onSubmit={submit}>
        <div className={styles.formMain}>
          <label>Title<input value={form.title} required onChange={(e) => setForm((c) => ({ ...c, title: e.target.value, slug: slugTouched ? c.slug : slugify(e.target.value) }))} /></label>
          {/* Deliberately not a <label>: a label forwards clicks to its first labelable
              descendant, which would be the editor toolbar's format <select>. */}
          <div className={styles.editorField}>
            <span>Content</span>
            <ClassicEditor key={`${draftKey}-${editorRun}`} draftKey={draftKey} value={form.content} title={form.title} onChange={(content) => field('content', content)} placeholder="Start writing your content…" />
          </div>
          <label>Excerpt<textarea rows={4} value={form.excerpt} onChange={(e) => field('excerpt', e.target.value)} placeholder="Leave empty to generate one from the content" /><button type="button" className={styles.secondaryButton} onClick={() => field('excerpt', makeExcerpt(form.content, excerptLength, excerptUnit))}>Generate from content</button></label>
          <SeoPanel
            fields={form}
            onChange={seoField}
            title={form.title}
            slug={form.slug}
            content={form.content}
            siteTitle={siteTitle}
            keywordsEnabled={appSettings.seo.meta_keywords_enabled}
          />
        </div>
        <aside className={styles.formAside}>
          {/* First, so saving does not mean scrolling past every setting. */}
          <div className={styles.formActions}><button type="button" className={styles.secondaryButton} onClick={onCancel}>Cancel</button><button className={styles.primaryButton} disabled={loading}>{loading ? 'Saving…' : 'Save content'}</button></div>
          <fieldset className={styles.checkGroup}>
            <legend>Comments</legend>
            <label className={styles.checkRow}><input type="checkbox" checked={form.comments_open} onChange={(e) => field('comments_open', e.target.checked)} /> Allow comments</label>
            <span className={styles.help}>Untick to stop new comments on this page or post.</span>
          </fieldset>
          <label>Slug<input value={form.slug} required onChange={(e) => { setSlugTouched(true); field('slug', e.target.value); }} /><span className={styles.help}>Lowercase letters, numbers, and hyphens.</span></label>
          <fieldset className={styles.checkGroup}>
            <legend>Content type</legend>
            <label className={styles.checkRow}><input type="checkbox" checked={form.is_post} onChange={(e) => field('is_post', e.target.checked)} /> Treat as blog post</label>
          </fieldset>
          <fieldset className={styles.checkGroup}>
            <legend>Tags</legend>
            <TagsInput value={editedTags ?? savedTags} onChange={setEditedTags} />
          </fieldset>
          <label>Category<select value={form.category_id} onChange={(e) => { field('category_id', e.target.value); if (e.target.value) field('is_post', true); }}><option value="">No category</option>{categories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}</select></label>
          {!form.is_post && <details open><summary>Embed post feed on this page</summary><label>Featured category<select value={form.featured_category_id} onChange={(e) => field('featured_category_id', e.target.value)}><option value="">All categories</option>{categories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}</select></label><label>Posts limit<input type="number" min="1" value={form.posts_limit} onChange={(e) => field('posts_limit', Number(e.target.value))} /></label><label>Layout<select value={form.display_layout} onChange={(e) => field('display_layout', e.target.value)}><option value="grid">Grid</option><option value="list">List</option></select></label></details>}
          <fieldset className={styles.checkGroup}>
            <legend>Featured image</legend>
            {form.og_image && <img src={form.og_image} alt="" style={{ display: 'block', maxWidth: '100%', height: 'auto', borderRadius: 6, marginBottom: 8 }} />}
            <label>Image address (URL)<input type="url" inputMode="url" placeholder="https://example.com/image.jpg" value={form.og_image} onChange={(e) => field('og_image', e.target.value.trim())} /></label>
            <div className={styles.formActions}>
              <button type="button" className={styles.secondaryButton} onClick={() => setPicking(true)}>{form.og_image ? 'Replace from Media Library' : 'Choose from Media Library'}</button>
              {form.og_image && <button type="button" className={styles.secondaryButton} onClick={() => field('og_image', '')}>Remove</button>}
            </div>
            <label>Alt text<input value={form.featured_image_alt} onChange={(e) => field('featured_image_alt', e.target.value)} placeholder="Describe the image" /></label>
            <span className={styles.help}>Paste the address of an image on another site, or choose one from the Media Library. It is shown under the title, used in post lists, and is the image shown when the page is shared (the same as the SEO panel&apos;s social image). Empty alt text uses the Media Library&apos;s, then the title.</span>
          </fieldset>
          <label>Page width
            <select value={form.layout} onChange={(e) => field('layout', e.target.value)}>
              <option value="boxed">Boxed</option>
              <option value="wide">Wide</option>
              <option value="full">Full width</option>
            </select>
            <span className={styles.help}>Boxed is the standard reading column. Full width removes the side gutters.</span>
          </label>
          <fieldset className={styles.checkGroup}>
            <legend>Show on this page</legend>
            <label className={styles.checkRow}><input type="checkbox" checked={form.show_header} onChange={(e) => field('show_header', e.target.checked)} /> Show header &amp; navigation</label>
            <label className={styles.checkRow}><input type="checkbox" checked={form.show_sidebar} onChange={(e) => field('show_sidebar', e.target.checked)} /> Show sidebar</label>
            <label className={styles.checkRow}><input type="checkbox" checked={form.show_footer} onChange={(e) => field('show_footer', e.target.checked)} /> Show footer</label>
            <span className={styles.help}>Turn the header and footer off for landing pages. The admin toolbar still shows for signed-in people.</span>
          </fieldset>
          <fieldset className={styles.checkGroup}>
            <legend>Sidebar</legend>
            <label>Side
              <select value={form.sidebar_side} onChange={(e) => field('sidebar_side', e.target.value)}>
                <option value="default">Same as the theme</option>
                <option value="right">Right</option>
                <option value="left">Left</option>
              </select>
            </label>
            <label className={styles.checkRow}><input type="checkbox" checked={form.sidebar_behavior === 'sticky' || form.sidebar_behavior === 'fixed'} onChange={(e) => field('sidebar_behavior', e.target.checked ? 'sticky' : 'default')} /> Sticky sidebar</label>
            <span className={styles.help}>Only used when Show sidebar is ticked. Sticky keeps the sidebar in view while the content scrolls and stops where the content ends; a tall sidebar scrolls inside itself. Unticked follows Appearance → Theme Editor → Sidebar. Phones always show the sidebar below the content.</span>
          </fieldset>
          <label>Status<select value={form.status} disabled={!canPublishPosts(role)} onChange={(e) => field('status', e.target.value)}><option value="draft">Draft</option><option value="published">Published</option></select></label>
        </aside>
      </form>
      {picking && (
        <MediaManager heading="Choose a featured image" onClose={() => setPicking(false)}
          onSelect={(item) => { setForm((current) => ({ ...current, og_image: item.url, featured_image_alt: current.featured_image_alt || item.alt_text || '' })); setPicking(false); }} />
      )}
    </section>
  );
}
