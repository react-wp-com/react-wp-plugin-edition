import { useEffect, useState, type KeyboardEvent } from 'react';
import { cleanPluginTag, MAX_PLUGIN_TAGS } from '../lib/pluginTags';
import { fetchRemoteCatalog } from '../lib/remotePlugins';
import styles from './PluginTagPicker.module.css';

interface Props {
  idPrefix: string;
  value: string[];
  onChange: (tags: string[]) => void;
  disabled?: boolean;
  /** Tags already in use here, offered while typing (e.g. on the developer's other plugins). */
  available?: string[];
}

/** Up to five tags: type a new one, pick one already in use, or click one that is popular in the marketplace. */
export default function PluginTagPicker({ idPrefix, value, onChange, disabled, available = [] }: Props) {
  const [text, setText] = useState('');
  const [popular, setPopular] = useState<string[]>([]);
  const full = value.length >= MAX_PLUGIN_TAGS;

  useEffect(() => {
    let active = true;
    // An unreachable marketplace only means no suggestions.
    void fetchRemoteCatalog({ perPage: 1 }).then((result) => { if (active) setPopular((result as { popularTags?: string[] }).popularTags || []); });
    return () => { active = false; };
  }, []);

  /** One tag, or a comma-separated list (pasted, or from a phone keyboard that sends no key event for the comma). */
  const add = (raw: string) => {
    const tags = [...new Set([...value, ...raw.split(',').map(cleanPluginTag).filter(Boolean)])].slice(0, MAX_PLUGIN_TAGS);
    setText('');
    if (tags.length > value.length) onChange(tags);
  };

  const onKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    add(text);
  };

  const suggestions = [...new Set([...popular, ...available])].filter((tag) => !value.includes(tag));

  return (
    <fieldset className={styles.picker}>
      <legend>Tags ({value.length}/{MAX_PLUGIN_TAGS})</legend>
      {value.length > 0 && (
        <ul className={styles.chips}>
          {value.map((tag) => (
            <li key={tag}>
              {tag}
              <button type="button" aria-label={`Remove tag ${tag}`} disabled={disabled} onClick={() => onChange(value.filter((entry) => entry !== tag))}>×</button>
            </li>
          ))}
        </ul>
      )}
      <input id={`${idPrefix}-tag`} className={styles.input} list={`${idPrefix}-tags`} value={text}
        disabled={disabled || full} aria-label="Add a tag" placeholder={full ? 'Remove one to add another' : 'Type a tag and press Enter'}
        onChange={(event) => { if (event.target.value.includes(',')) add(event.target.value); else setText(event.target.value); }} onKeyDown={onKey} onBlur={() => add(text)} />
      <datalist id={`${idPrefix}-tags`}>{suggestions.map((tag) => <option key={tag} value={tag} />)}</datalist>
      {!full && suggestions.length > 0 && (
        <div className={styles.suggestions}>
          <span>{popular.length ? 'Popular and used:' : 'Used:'}</span>
          {suggestions.slice(0, 12).map((tag) => <button key={tag} type="button" disabled={disabled} onClick={() => add(tag)}>+ {tag}</button>)}
        </div>
      )}
    </fieldset>
  );
}
