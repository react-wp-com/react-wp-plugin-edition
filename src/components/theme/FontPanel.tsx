import { useState, type Dispatch } from 'react';
import { customFontProblem, fontFaceCss, fontStack, maxCustomFonts, standardFonts, type ThemeFonts } from '../../lib/themeFonts.js';
import type { EditorAction } from './themeEditorState';
import settingsStyles from '../SiteSettings.module.css';
import styles from './ThemeEditor.module.css';

/** Appearance → Theme Editor → Fonts. */
export default function FontPanel({ fonts, dispatch }: { fonts: ThemeFonts; dispatch: Dispatch<EditorAction> }) {
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [problem, setProblem] = useState('');
  const set = (next: Partial<ThemeFonts>) => dispatch({ type: 'setFonts', fonts: { ...fonts, ...next } });

  const add = () => {
    const found = customFontProblem(name, url)
      || (fonts.custom.some((font) => font.name === name.trim()) ? 'A font with this name is already added.' : '')
      || (fonts.custom.length >= maxCustomFonts ? `You can add up to ${maxCustomFonts} fonts.` : '');
    setProblem(found);
    if (found) return;
    set({ custom: [...fonts.custom, { name: name.trim(), url: url.trim() }] });
    setName('');
    setUrl('');
  };

  const choose = (part: 'body' | 'heading', label: string) => (
    <label>{label}
      <select value={fonts[part]} onChange={(event) => set({ [part]: event.target.value })}>
        <option value="">Theme default</option>
        {fonts.custom.length > 0 && <optgroup label="Your fonts">{fonts.custom.map((font) => <option key={font.name} value={font.name}>{font.name}</option>)}</optgroup>}
        <optgroup label="Standard fonts">{standardFonts.map(([font]) => <option key={font} value={font}>{font}</option>)}</optgroup>
      </select>
    </label>
  );

  const sample = (part: 'body' | 'heading') => fontStack(fonts[part], fonts.custom) || undefined;

  return (
    <div className={styles.fontPanel}>
      <style>{fontFaceCss(fonts)}</style>
      {choose('body', 'Body text font')}
      {choose('heading', 'Heading font')}
      <div>
        <h3 style={{ fontFamily: sample('heading') }}>A heading looks like this</h3>
        <p style={{ fontFamily: sample('body') }}>Body text looks like this: The quick brown fox jumps over the lazy dog. 0123456789</p>
      </div>

      <h3>Add your own font</h3>
      <p className={styles.help}>
        Paste the address of a font file (.woff2, .woff, .ttf, .otf) or of a Google Fonts stylesheet. A font file on another
        site only loads if that site allows it. With Google Fonts, each visitor&apos;s browser contacts Google, so say so in your
        privacy policy. Only use fonts you are licensed to use. Added fonts also appear in the text editor&apos;s font list.
      </p>
      {/* Enter adds the font; this panel is not inside a form. */}
      <label>Font name<input value={name} onChange={(event) => setName(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') add(); }} placeholder="Inter" /></label>
      <label>Font address<input value={url} onChange={(event) => setUrl(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') add(); }} placeholder="https://fonts.googleapis.com/css2?family=Inter&display=swap" /></label>
      {problem && <div className={settingsStyles.error} role="alert"><span>{problem}</span></div>}
      <div><button type="button" className={settingsStyles.secondaryButton} onClick={add}>Add font</button></div>
      {fonts.custom.length > 0 && (
        <ul>
          {fonts.custom.map((font) => (
            <li key={font.name}>
              <span style={{ fontFamily: `'${font.name}', sans-serif` }}>{font.name}</span> <small>{font.url}</small>{' '}
              <button type="button" className={styles.smallButton} onClick={() => set({
                custom: fonts.custom.filter((entry) => entry.name !== font.name),
                body: fonts.body === font.name ? '' : fonts.body,
                heading: fonts.heading === font.name ? '' : fonts.heading,
              })}>Remove</button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
