import { useEffect, useState } from 'react';
import {
  canMergeContent,
  importContent,
  type ExistingChoice,
  type LoadedBackup,
  type MergeReport,
} from '../../lib/backup';
import styles from '../SiteSettings.module.css';

export { canMergeContent };

const CHOICES: Array<[ExistingChoice, string]> = [
  ['skip', 'Keep the one on this site'],
  ['replace', 'Replace it with the file’s'],
  ['copy', 'Keep both (add the file’s as a copy)'],
];

const COUNT_LABELS: Record<string, string> = {
  pages_added: 'pages added',
  posts_added: 'posts added',
  replaced: 'pages and posts replaced',
  copied: 'added as copies',
  kept: 'existing kept',
  unchanged: 'already the same',
  categories: 'categories added',
  terms: 'tags added',
  comments: 'comments added',
  menus: 'menus added',
  media: 'media items added',
};

const describeCounts = (counts: Record<string, number>) => (
  Object.entries(COUNT_LABELS).filter(([key]) => counts[key]).map(([key, label]) => `${counts[key]} ${label}`).join(', ') || 'nothing new'
);

/** Settings → Backup → Import → "Add to this site": preview, choose what happens to duplicates, import. */
export default function ContentMerge({ loaded, disabled, onBusy }: { loaded: LoadedBackup; disabled: boolean; onBusy: (busy: boolean) => void }) {
  const [preview, setPreview] = useState<MergeReport | null>(null);
  const [existing, setExisting] = useState<ExistingChoice>('skip');
  const [items, setItems] = useState<Record<string, ExistingChoice>>({});
  const [done, setDone] = useState<MergeReport | null>(null);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let stale = false;
    setPreview(null);
    setDone(null);
    setError('');
    setItems({});
    setExisting('skip');
    importContent(loaded, { existing: 'skip', items: {} }, true)
      .then((report) => { if (!stale) setPreview(report); })
      .catch((failure: Error) => { if (!stale) setError(failure.message); });
    return () => { stale = true; };
  }, [loaded]);

  const conflicts = preview?.conflicts || [];
  const replacing = conflicts.filter((conflict) => (items[conflict.key] || existing) === 'replace').length;

  const run = async () => {
    if (replacing && !window.confirm(`Replace ${replacing} item${replacing === 1 ? '' : 's'} on this site with the version in the file? This cannot be undone.`)) return;
    setWorking(true);
    onBusy(true);
    setError('');
    try {
      setDone(await importContent(loaded, { existing, items }, false));
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setWorking(false);
      onBusy(false);
    }
  };

  return (
    <>
      {error && <div className={styles.error} role="alert"><span>{error}</span></div>}
      {!preview && !error && <span className={styles.progress} role="status">Comparing the file with this site…</span>}

      {preview && !done && (
        <>
          <p className={styles.help}>
            {preview.counts.pages_added || 0} new pages and {preview.counts.posts_added || 0} new posts will be added
            {preview.counts.unchanged ? `; ${preview.counts.unchanged} are already the same and are left alone` : ''}.
          </p>
          {conflicts.length > 0 && (
            <fieldset disabled={disabled || working}>
              <legend>{conflicts.length} item{conflicts.length === 1 ? ' exists' : 's exist'} on this site with different content</legend>
              <label>
                For all of them{' '}
                <select value={existing} onChange={(event) => { setExisting(event.target.value as ExistingChoice); setItems({}); }}>
                  {CHOICES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select>
              </label>
              <ul className={styles.tableCounts}>
                {conflicts.map((conflict) => {
                  const canCopy = conflict.kind === 'page' || conflict.kind === 'post';
                  const value = items[conflict.key] || existing;
                  return (
                    <li key={conflict.key}>
                      <strong>{conflict.title}</strong> ({conflict.kind}, <code>{conflict.slug}</code>)
                      {conflict.current_updated && conflict.file_updated
                        ? <> — changed here {new Date(conflict.current_updated).toLocaleDateString()}, in the file {new Date(conflict.file_updated).toLocaleDateString()}</>
                        : null}{' '}
                      <select aria-label={`What to do with ${conflict.title}`} value={!canCopy && value === 'copy' ? 'skip' : value}
                        onChange={(event) => setItems({ ...items, [conflict.key]: event.target.value as ExistingChoice })}>
                        {CHOICES.filter(([choice]) => canCopy || choice !== 'copy').map(([choice, label]) => <option key={choice} value={choice}>{label}</option>)}
                      </select>
                    </li>
                  );
                })}
              </ul>
            </fieldset>
          )}
          <div className={styles.actions}>
            <button type="button" className={styles.saveButton} disabled={disabled || working} onClick={() => void run()}>
              {working ? 'Importing…' : 'Import into this site'}
            </button>
          </div>
        </>
      )}

      {done && (
        <div className={styles.success} role="status">
          <span>Import finished: {describeCounts(done.counts)}.</span>
          <button type="button" onClick={() => window.location.reload()}>Reload admin</button>
        </div>
      )}
      {done && done.warnings.length > 0 && (
        <div className={styles.warning} role="alert">
          <ul>{done.warnings.map((line) => <li key={line}>{line}</li>)}</ul>
        </div>
      )}
    </>
  );
}
