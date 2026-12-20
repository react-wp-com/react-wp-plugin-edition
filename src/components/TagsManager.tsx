import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { client, describeDbError } from '../lib/db';
import { listTagsWithCounts, mergeTags, type TagWithCount } from '../lib/tags';
import { rwp_sanitize_title } from '../lib/rwp-api/formatting';
import styles from './CategoriesManager.module.css';

/** Pages & Posts → Tags: create, edit, delete and merge the tags of posts and pages. */
export default function TagsManager() {
  const [tags, setTags] = useState<TagWithCount[]>([]);
  const [editing, setEditing] = useState<TagWithCount | null>(null);
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [description, setDescription] = useState('');
  const [slugTouched, setSlugTouched] = useState(false);
  const [indexed, setIndexed] = useState(true);
  const [filter, setFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');

  const load = useCallback(async () => {
    try {
      setTags(await listTagsWithCounts());
    } catch (loadError: unknown) {
      setError(`Unable to load tags: ${describeDbError(loadError)}`);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const reset = () => {
    setEditing(null);
    setName('');
    setSlug('');
    setDescription('');
    setSlugTouched(false);
    setIndexed(true);
  };

  const edit = (tag: TagWithCount) => {
    setEditing(tag);
    setName(tag.name);
    setSlug(tag.slug);
    setDescription(tag.description || '');
    setSlugTouched(true);
    setIndexed(!tag.noindex);
    setFeedback('');
    setError('');
  };

  const run = async (action: () => Promise<string>) => {
    setSaving(true);
    setError('');
    setFeedback('');
    try {
      setFeedback(await action());
      reset();
      await load();
    } catch (actionError: unknown) {
      setError(describeDbError(actionError));
    } finally {
      setSaving(false);
    }
  };

  const save = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void run(async () => {
      const payload = { taxonomy: 'post_tag', name: name.trim(), slug: rwp_sanitize_title(slug || name) || `tag-${crypto.randomUUID().slice(0, 8)}`, description: description.trim() };
      if (!payload.name || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(payload.slug)) throw new Error('A tag needs a name, and a slug of a–z, 0–9 and hyphens.');
      // Sent only when the column is there or the box is unticked, so saving still works on a database without it.
      const robots = !indexed || tags.some((tag) => tag.noindex !== undefined) ? { noindex: !indexed } : {};
      const result = editing
        ? await client.from('rwp_terms').update({ ...payload, ...robots }).eq('id', editing.id).select('id')
        : await client.from('rwp_terms').insert({ ...payload, ...robots }).select('id');
      if (result.error?.message.includes('noindex')) throw new Error('The database has no noindex column for tags yet. Update the database (run supabase/schema.sql), then save again.');
      if (result.error) throw result.error.code === '23505' ? new Error('That tag slug is already in use.') : result.error;
      if (!(result.data as unknown[] | null)?.length) throw new Error('The database skipped the save. Managing tags needs the manage_categories capability.');
      return editing ? 'Tag updated.' : 'Tag created.';
    });
  };

  const remove = (tag: TagWithCount) => {
    if (!window.confirm(`Delete the tag "${tag.name}"? Posts and pages stay; they lose this tag.`)) return;
    void run(async () => {
      const { data, error: deleteError } = await client.from('rwp_terms').delete().eq('id', tag.id).select('id');
      if (deleteError) throw deleteError;
      if (!(data as unknown[] | null)?.length) throw new Error('The database skipped the delete. Managing tags needs the manage_categories capability.');
      return 'Tag deleted.';
    });
  };

  const merge = (source: TagWithCount, targetId: string) => {
    const target = tags.find((tag) => tag.id === targetId);
    if (!target) return;
    if (!window.confirm(`Merge "${source.name}" into "${target.name}"? Its posts and pages move to "${target.name}" and "${source.name}" is deleted. This cannot be undone.`)) return;
    void run(async () => {
      await mergeTags(source.id, target.id);
      return `Merged "${source.name}" into "${target.name}".`;
    });
  };

  const term = filter.trim().toLowerCase();
  const shown = tags.filter((tag) => !term || `${tag.name} ${tag.slug}`.toLowerCase().includes(term));

  return (
    <section className={styles.container} aria-labelledby="tags-heading">
      <div className={styles.intro}>
        <div>
          <h2 id="tags-heading">Tags</h2>
          <p>Label posts and pages. Each tag has its own page at /tag/slug; search engines index it once it lists 3 or more items, unless you switch that off for the tag.</p>
        </div>
        <button type="button" className={styles.secondaryButton} onClick={reset}>＋ New tag</button>
      </div>
      {error && <div className={styles.error} role="alert">{error}</div>}
      {feedback && <div className={styles.feedback} role="status">{feedback}</div>}
      <div className={styles.layout}>
        <form className={styles.form} onSubmit={save}>
          <h3>{editing ? 'Edit tag' : 'Add tag'}</h3>
          <label>Name<input value={name} required maxLength={200} onChange={(event) => { setName(event.target.value); if (!slugTouched) setSlug(rwp_sanitize_title(event.target.value)); }} /></label>
          <label>Slug<input value={slug} onChange={(event) => { setSlugTouched(true); setSlug(event.target.value); }} /><span>Lowercase letters, numbers, and hyphens; left empty, one is made. A product tag with the same slug is listed on the same tag page.</span></label>
          <label>Description<textarea value={description} rows={4} onChange={(event) => setDescription(event.target.value)} placeholder="Shown on the tag page and in search results" /></label>
          <label className={styles.check}><input type="checkbox" checked={indexed} onChange={(event) => setIndexed(event.target.checked)} />Let search engines index this tag page</label>
          <div className={styles.actions}><button type="button" className={styles.cancelButton} onClick={reset}>Cancel</button><button type="submit" className={styles.primaryButton} disabled={saving}>{saving ? 'Saving…' : editing ? 'Update tag' : 'Add tag'}</button></div>
        </form>
        <div className={styles.tableCard}>
          {loading ? <div className={styles.empty}>Loading tags…</div> : tags.length === 0 ? <div className={styles.empty}>No tags yet. Add one here, or type it while editing a post.</div> : (
            <div className={styles.tableScroller}>
              <input type="search" value={filter} onChange={(event) => setFilter(event.target.value)} placeholder="Search tags…" aria-label="Search tags" />
              <table>
                <thead><tr><th>Name</th><th>Slug</th><th>Posts &amp; pages</th><th>Search engines</th><th>Actions</th></tr></thead>
                <tbody>{shown.map((tag) => (
                  <tr key={tag.id}>
                    <td><strong>{tag.name}</strong>{tag.description && <span>{tag.description}</span>}</td>
                    <td><a href={`/tag/${tag.slug}`} target="_blank" rel="noreferrer">{tag.slug}</a></td>
                    <td>{tag.count}</td>
                    <td>{tag.noindex ? 'Hidden' : tag.count < 3 ? 'Under 3 items' : 'Indexed'}</td>
                    <td>
                      <button type="button" className={styles.linkButton} onClick={() => edit(tag)}>Edit</button>
                      <button type="button" className={styles.deleteButton} disabled={saving} onClick={() => remove(tag)}>Delete</button>
                      {tags.length > 1 && (
                        <select value="" disabled={saving} aria-label={`Merge ${tag.name} into another tag`} onChange={(event) => merge(tag, event.target.value)}>
                          <option value="">Merge into…</option>
                          {tags.filter((other) => other.id !== tag.id).map((other) => <option key={other.id} value={other.id}>{other.name}</option>)}
                        </select>
                      )}
                    </td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
