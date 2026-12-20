import { lazy, Suspense, useState } from 'react';
import WidgetAreas from './WidgetAreas';
import styles from './SiteSettings.module.css';

// Its own chunk, as in App.tsx: dnd-kit and the code editor load only when the layout is opened.
const ThemeEditor = lazy(() => import('./theme/ThemeEditor'));

type Part = 'widgets' | 'layout';

const parts: Array<[Part, string]> = [['widgets', 'Widgets'], ['layout', 'Layout']];

/** Appearance → Sidebar: what is in the sidebar (widgets) and how it sits on the page (layout). */
export default function SidebarScreen() {
  // &area=sidebar is the old Theme Editor → Sidebar address.
  const [part, setPart] = useState<Part>(() => (new URLSearchParams(window.location.search).get('area') === 'sidebar' ? 'layout' : 'widgets'));
  // Once opened, the layout editor stays mounted so switching tabs keeps unsaved work.
  const [layoutOpened, setLayoutOpened] = useState(part === 'layout');

  const show = (next: Part) => {
    setPart(next);
    if (next === 'layout') setLayoutOpened(true);
  };

  return (
    <section className={styles.container} aria-labelledby="sidebar-screen-heading">
      <div className={styles.pageIntro}>
        <h2 id="sidebar-screen-heading">Sidebar</h2>
        <p>Widgets: what appears in your sidebars and footer widget area. Layout: which side the sidebar is on and how it behaves. Each tab is saved on its own.</p>
      </div>

      <div className={styles.tabs} role="tablist" aria-label="Sidebar settings">
        {parts.map(([id, label]) => (
          <button key={id} type="button" role="tab" aria-selected={part === id}
            className={part === id ? styles.tabActive : styles.tab} onClick={() => show(id)}>
            {label}
          </button>
        ))}
      </div>

      <div role="tabpanel" aria-label="Widgets" hidden={part !== 'widgets'}><WidgetAreas /></div>
      {layoutOpened && (
        <div role="tabpanel" aria-label="Layout" hidden={part !== 'layout'}>
          <Suspense fallback={<div className={styles.loading} role="status">Loading…</div>}>
            <ThemeEditor only="sidebar" active={part === 'layout'} />
          </Suspense>
        </div>
      )}
    </section>
  );
}
