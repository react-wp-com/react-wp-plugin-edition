import { useEffect, useId, useState, type KeyboardEvent } from 'react';
import { listTags, tagSlug } from '../lib/tags';
import styles from './CategoriesManager.module.css';

/** Tag chips with suggestions: type, then Enter or a comma adds it. A new name is created on save. */
export default function TagsInput({ value, onChange }: { value: string[]; onChange: (next: string[]) => void }) {
  const [known, setKnown] = useState<string[]>([]);
  const [draft, setDraft] = useState('');
  const listId = useId();

  useEffect(() => {
    void listTags().then((tags) => setKnown(tags.map((tag) => tag.name))).catch(() => {});
  }, []);

  const add = (text: string) => {
    const next = [...value];
    for (const name of text.split(',').map((part) => part.trim()).filter((part) => tagSlug(part))) {
      // Spelled as the existing tag when there is one, so "news" does not become a second "News".
      const spelled = known.find((tag) => tagSlug(tag) === tagSlug(name)) ?? name.slice(0, 200);
      if (!next.some((tag) => tagSlug(tag) === tagSlug(spelled))) next.push(spelled);
    }
    onChange(next);
    setDraft('');
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter' && event.key !== ',') return;
    event.preventDefault();
    if (draft.trim()) add(draft);
  };

  return (
    <div className={styles.tagField}>
      {value.length > 0 && (
        <ul className={styles.chips}>
          {value.map((tag) => (
            <li key={tag}>{tag}<button type="button" aria-label={`Remove tag ${tag}`} onClick={() => onChange(value.filter((other) => other !== tag))}>×</button></li>
          ))}
        </ul>
      )}
      <label>Add a tag
        <input value={draft} list={listId} onChange={(event) => setDraft(event.target.value)} onKeyDown={onKeyDown} onBlur={() => { if (draft.trim()) add(draft); }} placeholder="Type and press Enter" />
      </label>
      <datalist id={listId}>{known.filter((tag) => !value.includes(tag)).map((tag) => <option key={tag} value={tag} />)}</datalist>
    </div>
  );
}
