import { useEffect, useRef, useState } from 'react';
import { writePreviewDraft, type ThemeSettings } from '../../lib/theme';
import styles from './ThemeEditor.module.css';

/**
 * Theme Editor → Header: the site's home page in a frame, showing the unsaved header as it is edited.
 *
 * The frame loads `/?theme_preview=embed`, which reads the draft the editor keeps in localStorage (the same one
 * Live preview uses) and re-renders on every change through the storage event. It is a real page at a real width,
 * so the menu folds, dropdowns open on hover and the phone menu opens exactly as on the site; links and forms do
 * not navigate inside it (`initThemePreview`). Nothing leaves this browser.
 */

const screens = {
  desktop: { label: 'Desktop', width: 1280, height: 380 },
  tablet: { label: 'Tablet', width: 820, height: 560 },
  phone: { label: 'Phone', width: 390, height: 640 },
} as const;

type Screen = keyof typeof screens;

export default function HeaderPreview({ theme }: { theme: ThemeSettings }) {
  const [screen, setScreen] = useState<Screen>('desktop');
  const [ready, setReady] = useState(false);
  const [boxWidth, setBoxWidth] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const latest = useRef(theme);
  latest.current = theme;

  // The frame only enters preview mode when a draft exists as it loads, so the first one is written before it does.
  useEffect(() => {
    writePreviewDraft(latest.current);
    setReady(true);
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => writePreviewDraft(theme), 200);
    return () => window.clearTimeout(timer);
  }, [theme]);

  useEffect(() => {
    const element = box.current;
    if (!element) return undefined;
    setBoxWidth(element.clientWidth);
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(([entry]) => setBoxWidth(entry.contentRect.width));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const { width, height } = screens[screen];
  const scale = boxWidth ? Math.min(1, boxWidth / width) : 1;

  return (
    <section className={styles.headerPreview} aria-labelledby="header-preview-heading">
      <div className={styles.headerPreviewBar}>
        <h3 id="header-preview-heading">Preview</h3>
        <div className={styles.modeSwitch} role="radiogroup" aria-label="Screen size">
          {(Object.keys(screens) as Screen[]).map((value) => (
            <button key={value} type="button" role="radio" aria-checked={screen === value}
              className={screen === value ? styles.modeActive : styles.mode} onClick={() => setScreen(value)}>
              {screens[value].label}
            </button>
          ))}
        </div>
        <span className={styles.help}>
          Your unsaved header on the home page, {width}px wide{scale < 1 ? ', shrunk to fit' : ''}. Hover the menu to see its dropdowns and
          open the menu button to see the folded menu; links do not open here. A published Page Builder header template
          replaces this header on the site.
        </span>
      </div>
      <div ref={box} className={styles.headerPreviewBox} style={{ height: Math.round(height * scale) }}>
        <div style={{ width: Math.round(width * scale), height: Math.round(height * scale) }} className={styles.headerPreviewFit}>
          {ready && (
            <iframe title="Header preview" src="/?theme_preview=embed" width={width} height={height}
              style={{ transform: `scale(${scale})` }} />
          )}
        </div>
      </div>
    </section>
  );
}
