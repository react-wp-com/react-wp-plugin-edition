import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import styles from './AdminLayout.module.css';
import './adminTheme.css';
import { type UserRole, roleLabels } from '../lib/roles';

/** A friendly marker next to the role name in the header. Decorative only (aria-hidden). */
const roleEmoji: Record<UserRole, string> = {
  super_admin: '🌟',
  administrator: '👑',
  shop_manager: '🛒',
  editor: '✍️',
  author: '🖋️',
  contributor: '📝',
  subscriber: '🙂',
};
import type { AdminNavItem } from '../lib/adminNavigation';
import type { SiteBranding, ViewSiteTarget } from '../lib/settings';
import AdminToolbar from './AdminToolbar';
import AdminSearch from './AdminSearch';
import { useAdminReveal } from '../lib/adminReveal';
import { useViewerAvatar } from '../lib/viewerAvatar';

interface AdminLayoutProps {
  children: ReactNode;
  navigation: AdminNavItem[];
  activeSection: string;
  activeSubsection: string;
  onNavigate: (section: string, subsection?: string) => void;
  onLogout: () => void;
  userEmail?: string;
  branding: SiteBranding;
  role: UserRole;
  onViewSite: () => void;
  /** While a page or post is open in the editor: its public address ("View page" / "Preview page"). */
  viewPage?: { href: string; label: string };
  /** Shown as a count bubble next to Dashboard, like WordPress's update counts. */
  dashboardBadge?: number;
  /** Settings → Accounts → "View site opens": the same tab, or a new one. */
  viewSiteTarget?: ViewSiteTarget;
  /** Opens a page or post in the editor (a search result). */
  onOpenPage?: (id: string | number) => void;
}

export default function AdminLayout({
  children,
  navigation,
  activeSection,
  activeSubsection,
  onNavigate,
  onLogout,
  userEmail,
  branding,
  role,
  onViewSite,
  viewPage,
  dashboardBadge = 0,
  viewSiteTarget,
  onOpenPage,
}: AdminLayoutProps) {
  // The header stays on screen while scrolling and its height changes (long titles, narrow screens), so
  // anything else that sticks, such as the text editor's toolbar, reads it from here to sit below it.
  const contentRef = useRef<HTMLDivElement>(null);
  const headerRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const header = headerRef.current;
    if (!header || typeof ResizeObserver === 'undefined') return undefined;
    const measure = () => {
      const stuck = getComputedStyle(header).position === 'sticky';
      contentRef.current?.style.setProperty('--rwp-admin-header-height', `${stuck ? header.offsetHeight : 0}px`);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(header);
    measure();
    return () => observer.disconnect();
  }, []);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const avatar = useViewerAvatar();
  // A picture that cannot be loaded gives its place back to the initial.
  const [brokenAvatar, setBrokenAvatar] = useState('');
  // Finishes a jump from the search to a setting once its screen is drawn.
  useAdminReveal(`${activeSection}:${activeSubsection}`);
  const active = navigation.find((item) => item.id === activeSection);
  const activeSub = active?.submenu?.find((sub) => sub.id === activeSubsection);

  const navigate = (section: string, subsection?: string) => {
    onNavigate(section, subsection);
    setSidebarOpen(false);
  };

  const mark = branding.site_icon || branding.site_logo;

  // Sidebar entries are real links (same URL scheme as App's navigate), so right-click →
  // "Open link in new tab", Ctrl/Cmd-click and middle-click work. A plain left click stays in-app.
  const hrefFor = (section: string, subsection?: string) => {
    const query = new URLSearchParams({ section });
    if (subsection) query.set('tab', subsection);
    return `/admin?${query.toString()}`;
  };
  const followInApp = (event: MouseEvent<HTMLAnchorElement>, section: string, subsection?: string) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    navigate(section, subsection);
  };

  return (
    <div className={`${styles.shell} rwp-admin-shell`}>
      <AdminToolbar
        email={userEmail}
        role={role}
        view="admin"
        onViewSite={onViewSite}
        viewPage={viewPage}
        viewSiteTarget={viewSiteTarget}
        onProfile={() => onNavigate('profile')}
        onLogout={onLogout}
      />
      <div className={styles.workspace}>
        {sidebarOpen && (
          <button
            type="button"
            className={styles.backdrop}
            aria-label="Close navigation menu"
            onClick={() => setSidebarOpen(false)}
          />
        )}
        <aside className={`${styles.sidebar} ${sidebarOpen ? styles.sidebarOpen : ''}`} aria-label="Admin navigation">
          <a className={styles.brand} href="/" title="View site">
            {mark
              ? <img className={styles.brandImage} src={mark} alt="" />
              : <span className={styles.brandMark} aria-hidden="true">{(branding.site_title || 'R').charAt(0).toUpperCase()}</span>}
            <span>{branding.site_title}</span>
          </a>
          <nav>
            <p className={styles.navLabel}>Manage</p>
            <ul className={styles.navList}>
              {navigation.map((item) => {
                const isActive = item.id === activeSection;
                const submenu = item.submenu || [];
                return (
                  <li key={item.id}>
                    <a
                      href={hrefFor(item.id)}
                      className={`${styles.navItem} ${isActive ? styles.navItemActive : ''}`}
                      aria-current={isActive && !submenu.length ? 'page' : undefined}
                      aria-expanded={submenu.length ? isActive : undefined}
                      onClick={(event) => followInApp(event, item.id)}
                    >
                      <span className={styles.navIcon} aria-hidden="true">{item.icon}</span>
                      <span className={styles.navText}>{item.label}</span>
                      {item.id === 'dashboard' && dashboardBadge > 0 && (
                        <span className={styles.badge} title={`${dashboardBadge} setup item(s) need attention`}>{dashboardBadge}</span>
                      )}
                    </a>
                    {isActive && submenu.length > 0 && (
                      <ul className={styles.submenu}>
                        {submenu.map((sub) => (
                          <li key={sub.id}>
                            <a
                              href={hrefFor(item.id, sub.id)}
                              className={`${styles.subItem} ${sub.id === activeSubsection ? styles.subItemActive : ''}`}
                              aria-current={sub.id === activeSubsection ? 'page' : undefined}
                              onClick={(event) => followInApp(event, item.id, sub.id)}
                            >
                              {sub.icon && <span className={styles.subIcon} aria-hidden="true">{sub.icon}</span>}
                              {sub.label}
                            </a>
                          </li>
                        ))}
                      </ul>
                    )}
                  </li>
                );
              })}
            </ul>
          </nav>
          <div className={styles.sidebarFooter}>
            <button type="button" className={styles.logoutButton} onClick={onLogout}>
              <span className={styles.navIcon} aria-hidden="true">🚪</span>
              Log out
            </button>
          </div>
        </aside>

        <div className={styles.content} ref={contentRef}>
          <header className={styles.header} ref={headerRef}>
            <button
              type="button"
              className={styles.menuButton}
              aria-label="Open navigation menu"
              aria-expanded={sidebarOpen}
              onClick={() => setSidebarOpen(true)}
            >
              <span aria-hidden="true">☰</span>
            </button>
            <div className={styles.headerTitle}>
              <span className={styles.eyebrow}>{activeSub ? active?.label : 'Admin'}</span>
              <h1>
                {(activeSub || active)?.icon && <span className={styles.headerIcon} aria-hidden="true">{(activeSub || active)?.icon}</span>}
                {activeSub ? activeSub.label : active?.label}
              </h1>
            </div>
            <div className={styles.account}>
              <a className={styles.viewSiteButton} href="/" aria-label={viewSiteTarget === 'new-tab' ? 'View site (opens in a new tab)' : 'View site'} {...(viewSiteTarget === 'new-tab' ? { target: '_blank', rel: 'noreferrer' } : {})}>
                <span aria-hidden="true">🌐</span>
                <span className={styles.viewSiteLabel}>View site</span>
                {viewSiteTarget === 'new-tab' && <span className={styles.viewSiteLabel} aria-hidden="true">↗</span>}
              </a>
              <span className={styles.userBlock} title={`${userEmail || 'Administrator'} · ${roleLabels[role]}`}>
                <span className={styles.avatar} aria-hidden="true">
                  {avatar && avatar !== brokenAvatar
                    ? <img className={styles.avatarImage} src={avatar} alt="" onError={() => setBrokenAvatar(avatar)} />
                    : (userEmail || 'A').charAt(0).toUpperCase()}
                </span>
                <span className={styles.userText}>
                  <span className={styles.email}>{userEmail || 'Administrator'}</span>
                  <span className={styles.roleChip}><span aria-hidden="true">{roleEmoji[role]} </span>{roleLabels[role]}</span>
                </span>
              </span>
            </div>
          </header>
          <main className={`${styles.main} rwp-admin-screen`}>
            {/* First on every admin screen: one search for settings, screens, plugins, content and media. */}
            <AdminSearch navigation={navigation} onNavigate={navigate} onOpenPage={onOpenPage} />
            {children}
          </main>
        </div>
      </div>
    </div>
  );
}
