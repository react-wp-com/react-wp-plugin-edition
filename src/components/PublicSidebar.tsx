import { useEffect, useState } from 'react';
import { emptyAreas, loadWidgetAreas, type WidgetAreas } from '../lib/widgets';
import type { Post } from '../lib/types';
import { useTheme } from '../lib/theme';
import { useTranslation } from '../context/I18nContext';
import { HookSlot } from '../core/HookSlot';
import WidgetRenderer from './WidgetRenderer';
import { ThemeSidebarBlocks } from './theme/ThemeLayoutRenderer';
import styles from './PublicHome.module.css';

interface PublicSidebarProps {
  recentPosts?: Post[];
  search?: string;
  onSearch?: (value: string) => void;
  /** A page's own choice ("sticky", "fixed", "scroll"); anything else follows the Theme Editor. */
  behavior?: string | null;
  /** A single post: shows the Post Sidebar widgets, or the page ones while that area is empty. */
  isPost?: boolean;
}

/**
 * The sidebar's blocks come from Appearance → Theme Editor → Sidebar. Its default is one Widget
 * area, which renders the widgets from Menus → Sidebar & Widgets, and falls back to the original
 * hardcoded sidebar when none are configured, so existing sites do not lose their sidebar.
 */
export default function PublicSidebar({ recentPosts = [], search, onSearch, behavior: pageBehavior, isPost = false }: PublicSidebarProps) {
  const [areas, setAreas] = useState<WidgetAreas | null>(null);
  const { theme } = useTheme();
  const { t } = useTranslation();

  useEffect(() => {
    loadWidgetAreas()
      .then(setAreas)
      .catch(() => setAreas(emptyAreas));
  }, []);

  const behavior = pageBehavior === 'scroll' || pageBehavior === 'sticky' || pageBehavior === 'fixed' ? pageBehavior : theme.layout.sidebar.options.behavior;
  const className = `${styles.sidebar} rwp-sidebar${behavior === 'sticky' ? ' rwpt-sidebar-sticky' : behavior === 'fixed' ? ' rwpt-sidebar-fixed' : ''}`;
  if (areas === null) return <aside className={className} aria-label="Sidebar" />;

  const renderWidgetArea = (source: 'sidebar' | 'footer') => {
    const widgets = source === 'sidebar' && isPost && areas.post_sidebar.length ? areas.post_sidebar : areas[source];
    if (widgets.length > 0) {
      return <div className="rwpt-widget-stack">{widgets.map((widget) => <WidgetRenderer key={widget.id} widget={widget} />)}</div>;
    }
    if (source === 'footer') return null;
    return (
      <div className="rwpt-widget-stack">
        {onSearch && (
          <div className={styles.widget}>
            <h2>{t('header.search', 'Search')}</h2>
            <label htmlFor="public-search" className={styles.srOnly}>{t('header.searchPosts', 'Search posts…')}</label>
            <input id="public-search" type="search" value={search}
              onChange={(event) => onSearch(event.target.value)} placeholder={t('header.searchPosts', 'Search posts…')} />
          </div>
        )}
        {recentPosts.length > 0 && (
          <div className={styles.widget}>
            <h2>Recent Posts</h2>
            <ul>{recentPosts.map((post) => <li key={post.id}><a href={`/${post.slug}`}>{post.title}</a></li>)}</ul>
          </div>
        )}
        <div className={styles.widget}>
          <h2>Meta</h2>
          <ul><li><a href="/admin">{t('header.login', 'Log in')}</a></li></ul>
        </div>
      </div>
    );
  };

  return (
    <aside className={className} aria-label="Sidebar">
      <ThemeSidebarBlocks renderWidgetArea={renderWidgetArea} />
      {/* Plugin widgets, below whatever the Theme Editor placed. */}
      <HookSlot name="sidebar_widgets" wrapper={(children) => <div className="rwpt-widget-stack">{children}</div>} />
    </aside>
  );
}
