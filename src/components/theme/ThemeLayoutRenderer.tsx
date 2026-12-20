import {
  Component, createContext, useContext, useEffect, useId, useRef, useState,
  type CSSProperties, type ErrorInfo, type ReactNode,
} from 'react';
import { KeyRound, Lock, LogIn, LogOut, Pencil, Search, Sparkles, Star, User, UserCircle, UserPlus, X, type LucideIcon } from 'lucide-react';
import LiveSearch from '../LiveSearch';
import layoutStyles from '../PublicLayout.module.css';
import homeStyles from '../PublicHome.module.css';
import ContentRenderer from '../ContentRenderer';
import LoginButton from '../LoginButton';
import LanguageSwitcher from '../LanguageSwitcher';
import WidgetRenderer from '../WidgetRenderer';
import { client } from '../../lib/db';
import { injectSnippet, useAppSettings } from '../../lib/appSettings';
import { MenuLabel, resolveMenuLinks, useMenuViewer, type DynamicMenuLink, type ResolvedMenuLink } from '../../lib/dynamicMenu';
import { PLATFORM_NAME, PLATFORM_URL } from '../../lib/platform';
import { rwp } from '../../lib/rwp';
import { brandParts, type SiteBranding } from '../../lib/settings';
import {
  areaHasType, cleanUrl, defaultHeaderOptions, exitThemePreview, fillPlaceholders, getBlockDefinition, headerCollapseWidths,
  isThemePreview, isThemePreviewEmbed, rowZones, socialNetworks, themeStylesheet, useTheme,
  type HeaderOptions, type RowZone, type ThemeAreaId, type ThemeBlock, type ThemeSettings,
} from '../../lib/theme';
import type { Widget, WidgetAreas, WidgetType } from '../../lib/widgets';
import './theme.css';
import './header.css';

/**
 * Renders the Theme Editor's layout on the public site.
 *
 * Every block is wrapped in its own error boundary, so a block that throws (bad saved settings, a
 * plugin header item, a shortcode inside Custom HTML) disappears on its own instead of taking the
 * page down. HTML goes through ContentRenderer, which sanitises it and runs shortcodes.
 *
 * Class names starting rwp- and rwpt- are global and stable on purpose: they are what Custom CSS
 * targets, so never turn them into CSS module classes.
 */

// Shared page data -------------------------------------------------------------------------------

export interface ThemeChrome {
  siteTitle: string;
  branding?: Pick<SiteBranding, 'site_tagline' | 'site_logo' | 'header_display' | 'logo_height'>;
  /** The primary menu (Appearance → Menus), before placeholders are resolved. */
  menuLinks: DynamicMenuLink[];
  signedIn: boolean;
  showAuthLinks: boolean;
  canRegister: boolean;
  /** Widget areas from Appearance → Sidebar; null while loading. */
  widgets: WidgetAreas | null;
}

const ThemeChromeContext = createContext<ThemeChrome>({
  siteTitle: '', menuLinks: [], signedIn: false, showAuthLinks: true, canRegister: true, widgets: null,
});

export const ThemeChromeProvider = ThemeChromeContext.Provider;
export const useThemeChrome = () => useContext(ThemeChromeContext);

// Document: CSS and scripts ----------------------------------------------------------------------

let scriptsInjected = false;

/**
 * Writes Custom CSS into <style id="rwp-theme-css"> at the end of <head> (after the app's own
 * stylesheet, so equal-specificity rules win), and injects the <head> code and footer scripts once.
 * On npm start server/seo.mjs already wrote all three and added <meta name="rwp-theme">, so only
 * the CSS is refreshed here. A preview never runs scripts: unsaved code would run on every edit.
 */
export const applyThemeDocument = (theme: ThemeSettings) => {
  const css = themeStylesheet(theme);
  let style = document.getElementById('rwp-theme-css') as HTMLStyleElement | null;
  if (!style && css) {
    style = document.createElement('style');
    style.id = 'rwp-theme-css';
    document.head.appendChild(style);
  }
  // textContent, not innerHTML: "</style>" inside the CSS cannot end the element this way.
  if (style && style.textContent !== css) style.textContent = css;

  // Subscribers visiting /admin see the public home page, but scripts stay off the admin URL.
  const isAdminUrl = window.location.pathname.replace(/\/+$/, '') === '/admin';
  if (isThemePreview() || isAdminUrl || scriptsInjected || document.querySelector('meta[name="rwp-theme"]')) return;
  scriptsInjected = true;
  injectSnippet(theme.custom_header_code, 'head');
  injectSnippet(theme.custom_footer_code, 'body-end');
};

/** Keeps the page's CSS in step with the theme, including live preview updates. */
export function useThemeDocument() {
  const { theme, loaded } = useTheme();
  useEffect(() => {
    if (loaded) applyThemeDocument(theme);
  }, [loaded, theme]);
}

export function ThemePreviewBanner() {
  const { preview } = useTheme();
  // The Theme Editor's own header preview frame says what it is itself.
  if (!preview || isThemePreviewEmbed()) return null;
  return (
    <div className="rwpt-preview-banner" role="status">
      <span><strong>Theme preview.</strong> You are seeing unsaved changes from the Theme Editor, and only in this browser. Unsaved &lt;head&gt; code and footer scripts do not run here.</span>
      <button type="button" onClick={exitThemePreview}>Exit preview</button>
    </div>
  );
}

// Error boundary ---------------------------------------------------------------------------------

interface BoundaryProps { label: string; children: ReactNode }

export class ThemeErrorBoundary extends Component<BoundaryProps, { error: Error | null }> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(`Theme block "${this.props.label}" failed to render and was hidden.`, error, info.componentStack);
  }

  render() {
    if (!this.state.error) return this.props.children;
    // Visitors see nothing; the person previewing sees why the block vanished.
    return isThemePreview()
      ? <div className="rwpt-block-error" role="alert">“{this.props.label}” failed to render: {this.state.error.message}</div>
      : null;
  }
}

// Block frame ------------------------------------------------------------------------------------

export function BlockFrame({ block, children, className = '' }: { block: ThemeBlock; children: ReactNode; className?: string }) {
  const { style } = block;
  if (!style.visible) return null;
  const classes = [
    'rwpt-block',
    `rwpt-block-${block.type}`,
    style.align !== 'inherit' ? `rwpt-align-${style.align}` : '',
    style.hide_mobile ? 'rwpt-hide-mobile' : '',
    style.hide_desktop ? 'rwpt-hide-desktop' : '',
    className,
  ].filter(Boolean).join(' ');
  const inline: CSSProperties = {
    padding: style.padding ? `${style.padding}px` : undefined,
    background: style.background || undefined,
    color: style.color || undefined,
  };
  const label = getBlockDefinition(block.type)?.label || block.type;
  return (
    <div className={classes} style={inline} data-rwpt-block={block.id} data-rwpt-type={block.type}>
      {/* Keyed on the settings so a preview recovers as soon as the setting is fixed. */}
      <ThemeErrorBoundary key={JSON.stringify(block.settings)} label={label}>{children}</ThemeErrorBoundary>
    </div>
  );
}

const text = (value: unknown) => (typeof value === 'string' ? value : '');

/** The area's HTML from Code mode. */
export const areaCode = (theme: ThemeSettings, area: ThemeAreaId) =>
  area === 'header' ? theme.custom_header_html
    : area === 'footer' ? theme.custom_footer_html
      : area === 'sidebar' ? theme.custom_sidebar_code : '';

/** Code mode HTML goes where its block is; with no block, at the end of the area. */
export function UnplacedAreaCode({ area }: { area: ThemeAreaId }) {
  const { theme } = useTheme();
  const html = areaCode(theme, area);
  if (!html.trim() || areaHasType(theme.layout[area], 'area-code')) return null;
  return (
    <div className="rwpt-block rwpt-block-area-code">
      <ThemeErrorBoundary label={`${area} code`}><ContentRenderer html={html} /></ThemeErrorBoundary>
    </div>
  );
}

// Blocks -----------------------------------------------------------------------------------------

function Brand() {
  const { siteTitle, branding } = useThemeChrome();
  const stacked = useContext(HeaderLayoutContext)?.options.brand_layout === 'stacked';
  const { logo: showLogo, title: showTitle, tagline: showTagline } = brandParts(branding || {});
  return (
    <a className={`${layoutStyles.brand} rwp-brand${stacked ? ' rwpt-brand-stacked' : ''}`} href="/">
      {showLogo && (
        <img className={layoutStyles.brandLogo} src={branding?.site_logo} alt={showTitle ? '' : siteTitle} style={{ height: branding?.logo_height || 44 }} />
      )}
      {(showTitle || showTagline) && (
        <span className={layoutStyles.brandText}>
          {showTitle && <strong>{siteTitle}</strong>}
          {showTagline && <span className="rwpt-brand-tagline">{branding?.site_tagline}</span>}
        </span>
      )}
    </a>
  );
}

/** The primary menu from the page, or a menu row by id. */
function useMenuLinks(menuId: string): ResolvedMenuLink[] {
  const { menuLinks } = useThemeChrome();
  const viewer = useMenuViewer();
  const { settings: appSettings } = useAppSettings();
  const [stored, setStored] = useState<DynamicMenuLink[] | null>(null);

  useEffect(() => {
    if (!menuId) return undefined;
    let mounted = true;
    client.from('menus').select('items').eq('id', menuId).maybeSingle()
      .then(({ data }) => {
        if (mounted) setStored(Array.isArray(data?.items) ? data.items as DynamicMenuLink[] : []);
      });
    return () => { mounted = false; };
  }, [menuId]);

  return resolveMenuLinks(menuId ? stored || [] : menuLinks, viewer, appSettings.menu.profile_url);
}

/**
 * The header's layout, shared with its blocks (Theme Editor → Header → options). `compact` is true while the menu is
 * folded into the menu button; `actionsInMenu` is the Header action buttons block when it moves into that menu.
 */
interface HeaderLayout {
  options: HeaderOptions;
  compact: boolean;
  actionsInMenu: ThemeBlock | null;
}

const HeaderLayoutContext = createContext<HeaderLayout | null>(null);

/**
 * Whether the menu is folded at this screen width. Decided here rather than by a CSS media query so the width is a
 * setting (`collapse_at`), and so the page builder can show it for the device it previews (`forced`).
 */
function useCompactHeader(collapseAt: HeaderOptions['collapse_at'], forced?: boolean): boolean {
  const query = collapseAt === 'always' ? '' : `(max-width: ${headerCollapseWidths[collapseAt]}px)`;
  const matches = () => !query || (typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(query).matches);
  const [compact, setCompact] = useState(matches);
  useEffect(() => {
    if (!query || typeof window.matchMedia !== 'function') {
      setCompact(!query);
      return undefined;
    }
    const list = window.matchMedia(query);
    const update = () => setCompact(list.matches);
    update();
    list.addEventListener('change', update);
    return () => list.removeEventListener('change', update);
  }, [query]);
  return forced ?? compact;
}

const actionIcons: Record<string, LucideIcon> = {
  user: User, 'user-circle': UserCircle, 'user-plus': UserPlus, 'log-in': LogIn, key: KeyRound, lock: Lock,
  pencil: Pencil, sparkles: Sparkles, star: Star,
};

/** The language switcher, plugin buttons, Register and Log in / account, wherever the header puts them. */
function ActionItems({ block, className }: { block: ThemeBlock; className: string }) {
  const [, refresh] = useState(0);
  const { signedIn, showAuthLinks, canRegister } = useThemeChrome();
  // Plugins register header items when they activate, which can be after the first render.
  useEffect(() => rwp.subscribe(() => refresh((value) => value + 1)), []);
  const items = block.settings.show_plugin_items ? rwp.getHeaderItems() : [];
  const register = Boolean(showAuthLinks && block.settings.show_register && !signedIn && canRegister);
  const login = Boolean(showAuthLinks && block.settings.show_login);
  // Layouts saved before the language switcher existed have no such setting, so it is opt-out,
  // not opt-in: otherwise every site with a saved theme would silently lose the switcher.
  // LanguageSwitcher itself renders nothing for a one-language site or when the setting is off.
  const languages = block.settings.show_language_switcher !== false;
  if (!items.length && !register && !login && !languages) return null;
  const display = text(block.settings.button_display) || 'both';
  const style = text(block.settings.button_style) || 'filled';
  const icon = (name: string) => {
    // "Icon only" with no icon chosen still needs something to press.
    const Icon = display === 'text' ? undefined : actionIcons[name] || (display === 'icon' ? User : undefined);
    return Icon ? <Icon size={17} aria-hidden="true" /> : null;
  };
  const registerIcon = icon(text(block.settings.register_icon));
  return (
    <span className={`${className} rwpt-actions rwpt-actions-${style}${display === 'icon' ? ' rwpt-actions-icon' : ''}`}>
      {languages && <LanguageSwitcher />}
      {items.map(({ id, component: Item }) => <ThemeErrorBoundary key={id} label={`Header item ${id}`}><Item /></ThemeErrorBoundary>)}
      {register && (
        <a className="rwpt-action rwpt-action-register" href="/register" title={display === 'icon' ? 'Register' : undefined}>
          {registerIcon}<span className="rwpt-action-label">Register</span>
        </a>
      )}
      {login && (
        <LoginButton variant="button" className="rwpt-action rwpt-action-login" loginIcon={icon(text(block.settings.login_icon))}
          logoutIcon={display === 'text' ? null : <LogOut size={17} aria-hidden="true" />} />
      )}
    </span>
  );
}

const isCurrentPage = (url: string) => {
  try {
    const target = new URL(url, window.location.origin);
    const trim = (path: string) => path.replace(/\/+$/, '');
    return !target.hash && target.origin === window.location.origin && trim(target.pathname) === trim(window.location.pathname);
  } catch {
    return false;
  }
};

function NavItem({ link, compact, onNavigate }: { link: ResolvedMenuLink; compact: boolean; onNavigate: () => void }) {
  const [open, setOpen] = useState(false);
  const submenuId = useId();
  const parentLink = useRef<HTMLAnchorElement>(null);
  const accessibleName = link.label ? undefined : link.name;
  const current = isCurrentPage(link.url) ? 'page' : undefined;

  if (!link.children?.length) {
    return <a href={link.url} onClick={onNavigate} aria-label={accessibleName} aria-current={current}><MenuLabel link={link} /></a>;
  }

  const submenu = (
    <div id={submenuId} className={`${layoutStyles.submenu} rwp-submenu${open ? ` ${layoutStyles.submenuOpen} rwpt-submenu-open` : ''}`}>
      {link.children.map((child) => (
        <a key={`${child.name}-${child.url}`} href={child.url} onClick={onNavigate} aria-label={child.label ? undefined : child.name}
          aria-current={isCurrentPage(child.url) ? 'page' : undefined}>
          <MenuLabel link={child} />
        </a>
      ))}
    </div>
  );

  // Folded menu: no hover on touch screens, so the arrow beside the link opens and closes the submenu.
  if (compact) {
    return (
      <div className={`${layoutStyles.hasChildren} rwp-has-children`}>
        <div className="rwpt-nav-row">
          <a href={link.url} onClick={onNavigate} aria-label={accessibleName} aria-current={current}><MenuLabel link={link} /></a>
          <button type="button" className="rwpt-submenu-toggle" aria-expanded={open} aria-controls={submenuId}
            aria-label={`${open ? 'Hide' : 'Show'} the ${link.name} submenu`} onClick={() => setOpen((value) => !value)}>
            <span aria-hidden="true">▾</span>
          </button>
        </div>
        {submenu}
      </div>
    );
  }

  return (
    <div
      className={`${layoutStyles.hasChildren} rwp-has-children`}
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
      // Focus events bubble, so this also opens when a keyboard user tabs into the submenu.
      onFocus={() => setOpen(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node)) setOpen(false);
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || !open) return;
        setOpen(false);
        parentLink.current?.focus();
      }}
    >
      <a ref={parentLink} href={link.url} aria-haspopup="true" aria-expanded={open} aria-controls={submenuId} aria-current={current} onClick={onNavigate} aria-label={accessibleName}>
        <MenuLabel link={link} /> <span aria-hidden="true">▾</span>
      </a>
      {submenu}
    </div>
  );
}

function PrimaryMenu({ menuId }: { menuId: string }) {
  const layout = useContext(HeaderLayoutContext);
  const compact = Boolean(layout?.compact);
  const options = layout?.options || defaultHeaderOptions;
  const drawer = compact && options.mobile_menu !== 'dropdown';
  const [open, setOpen] = useState(false);
  const links = useMenuLinks(menuId);
  const panelId = useId();
  const toggle = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLElement>(null);

  // A wider window unfolds the menu, which closes it.
  useEffect(() => { if (!compact) setOpen(false); }, [compact]);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setOpen(false);
      toggle.current?.focus();
    };
    document.addEventListener('keydown', onKey);
    // A side panel covers the page: the page does not scroll under it, and keyboard users start inside it.
    const root = document.documentElement;
    const overflow = root.style.overflow;
    if (drawer) {
      root.style.overflow = 'hidden';
      panel.current?.querySelector<HTMLElement>('a[href], button')?.focus();
    }
    return () => {
      document.removeEventListener('keydown', onKey);
      if (drawer) root.style.overflow = overflow;
    };
  }, [open, drawer]);

  const close = () => setOpen(false);
  const navClasses = [layoutStyles.nav, 'rwp-nav', `rwpt-submenu-${options.submenu_align}`, open ? 'rwpt-nav-open' : '']
    .filter(Boolean).join(' ');
  return (
    <>
      <button ref={toggle} type="button" className={`${layoutStyles.menuButton} rwp-nav-toggle`} aria-label="Toggle navigation" aria-expanded={open}
        aria-controls={panelId} onClick={() => setOpen((value) => !value)}>
        <span className={layoutStyles.menuIcon} aria-hidden="true" />
      </button>
      {drawer && open && <div className="rwpt-nav-backdrop" aria-hidden="true" onClick={close} />}
      <nav ref={panel} id={panelId} className={navClasses} aria-label="Primary navigation">
        {drawer && (
          <button type="button" className="rwpt-nav-close" onClick={() => { close(); toggle.current?.focus(); }}>
            <span aria-hidden="true">✕</span> Close menu
          </button>
        )}
        {links.map((link) => <NavItem key={`${link.name}-${link.url}`} link={link} compact={compact} onNavigate={close} />)}
        {compact && layout?.actionsInMenu && <ActionItems block={layout.actionsInMenu} className={`${layoutStyles.navAccount} rwp-nav-account`} />}
      </nav>
    </>
  );
}

function HeaderActions({ block }: { block: ThemeBlock }) {
  const layout = useContext(HeaderLayoutContext);
  // With the menu folded these may move into it (drawn by PrimaryMenu) or be hidden.
  if (layout?.compact && (layout.actionsInMenu?.id === block.id || layout.options.mobile_actions === 'hidden')) return null;
  return <ActionItems block={block} className={`${layoutStyles.authLinks} rwp-header-actions`} />;
}

/** The header's compact search: a magnifier that opens the box in a panel under the header. */
function SearchToggle({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const panelId = useId();

  useEffect(() => {
    if (!open) return undefined;
    root.current?.querySelector('input')?.focus();
    const onPointer = (event: Event) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setOpen(false);
      button.current?.focus();
    };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const Icon = open ? X : Search;
  return (
    <div ref={root} className="rwpt-search-toggle">
      <button ref={button} type="button" className="rwpt-search-button" aria-label={open ? 'Close search' : 'Search'}
        aria-expanded={open} aria-controls={panelId} onClick={() => setOpen((value) => !value)}>
        <Icon size={19} aria-hidden="true" />
      </button>
      {open && <div id={panelId} className="rwpt-search-panel">{children}</div>}
    </div>
  );
}

function SearchBar({ block }: { block: ThemeBlock }) {
  const inHeader = Boolean(useContext(HeaderLayoutContext));
  // Blocks saved before the button existed have no button_text, and get the button too.
  const button = typeof block.settings.button_text === 'string' ? block.settings.button_text : 'Go';
  const search = (
    <LiveSearch className="rwpt-search" inputId={`search-${block.id}`} buttonLabel={button}
      placeholder={text(block.settings.placeholder) || 'Search posts…'} />
  );
  return inHeader && block.settings.header_display !== 'box' ? <SearchToggle>{search}</SearchToggle> : search;
}

function SocialLinks({ block }: { block: ThemeBlock }) {
  const links = socialNetworks
    .map(([key, label]) => ({ key, label, url: cleanUrl(block.settings[key]) }))
    .filter((link) => link.url);
  if (!links.length) return null;
  return (
    <ul className="rwpt-social">
      {links.map((link) => (
        <li key={link.key}><a href={link.url} target="_blank" rel="noopener noreferrer" className={`rwpt-social-${link.key}`}>{link.label}</a></li>
      ))}
    </ul>
  );
}

function MenuLinks({ menuId }: { menuId: string }) {
  const links = useMenuLinks(menuId);
  if (!links.length) return null;
  return (
    <ul className="rwpt-menu-links">
      {links.map((link) => (
        <li key={`${link.name}-${link.url}`}><a href={link.url} aria-label={link.label ? undefined : link.name}><MenuLabel link={link} size={20} /></a></li>
      ))}
    </ul>
  );
}

/** Blocks that are the existing widgets reuse WidgetRenderer, so both render identically. */
const widgetTypeFor: Partial<Record<ThemeBlock['type'], WidgetType>> = {
  'recent-posts': 'recent-posts', categories: 'categories', login: 'login',
};

const asWidget = (block: ThemeBlock, type: WidgetType): Widget => ({
  id: block.id,
  type,
  title: text(block.settings.title),
  settings: {
    count: Number(block.settings.count) || 5,
    showCounts: Boolean(block.settings.show_counts),
    label: text(block.settings.label),
    style: text(block.settings.style) || 'button',
  },
});

/** Sidebar and footer blocks sit in the widget card style; header blocks are bare. */
function Titled({ area, title, children }: { area: ThemeAreaId; title: string; children: ReactNode }) {
  if (area === 'header') return <>{children}</>;
  return (
    <div className={homeStyles.widget}>
      {title && <h2>{title}</h2>}
      {children}
    </div>
  );
}

export interface ChromeBlockProps {
  block: ThemeBlock;
  area: ThemeAreaId;
  /** Lets the sidebar keep its original fallback widgets when none are configured. */
  renderWidgetArea?: (source: 'sidebar' | 'footer') => ReactNode;
}

export function ChromeBlock({ block, area, renderWidgetArea }: ChromeBlockProps) {
  const { theme } = useTheme();
  const chrome = useThemeChrome();
  const settings = block.settings;
  const fill = (value: unknown) => fillPlaceholders(text(value), { site_title: chrome.siteTitle, site_tagline: chrome.branding?.site_tagline });
  const widgetType = widgetTypeFor[block.type];
  if (widgetType) return <WidgetRenderer widget={asWidget(block, widgetType)} />;

  switch (block.type) {
    case 'site-logo': return <Brand />;
    case 'primary-menu': return <PrimaryMenu menuId={text(settings.menu_id)} />;
    case 'header-actions': return <HeaderActions block={block} />;
    case 'search': return <Titled area={area} title={text(settings.title)}><SearchBar block={block} /></Titled>;
    case 'social-icons': return <Titled area={area} title={text(settings.title)}><SocialLinks block={block} /></Titled>;
    case 'menu': return <Titled area={area} title={text(settings.title)}><MenuLinks menuId={text(settings.menu_id)} /></Titled>;
    case 'custom-html': return <Titled area={area} title={text(settings.title)}><ContentRenderer html={text(settings.html)} applyContentFilters={false} /></Titled>;
    case 'text': return <p className="rwpt-text">{fill(settings.text)}</p>;
    case 'copyright': return <span className="rwpt-copyright">{fill(settings.text)}</span>;
    case 'powered-by': {
      // The brand name is the link text on purpose: a plain "React-WP" anchor is an honest credit, not a keyword-stuffed one.
      const [before, ...rest] = fill(settings.text).split('{react_wp}');
      const after = rest.join(PLATFORM_NAME);
      const name = settings.show_link === false
        ? PLATFORM_NAME
        : <a href={PLATFORM_URL} target="_blank" rel="noopener">{PLATFORM_NAME}</a>;
      return <p className="rwpt-text rwpt-attribution">{before}{rest.length ? name : null}{after}</p>;
    }
    case 'area-code': return <ContentRenderer html={areaCode(theme, area)} applyContentFilters={false} />;
    case 'widget-area': {
      const source = settings.source === 'footer' ? 'footer' : 'sidebar';
      if (renderWidgetArea) return <>{renderWidgetArea(source)}</>;
      const widgets = chrome.widgets?.[source] || [];
      if (!widgets.length) return null;
      return (
        <div className={area === 'footer' ? 'rwpt-widget-grid' : 'rwpt-widget-stack'}>
          {widgets.map((widget) => <WidgetRenderer key={widget.id} widget={widget} />)}
        </div>
      );
    }
    default:
      return null;
  }
}

export function AreaBlocks({ area, blocks, renderWidgetArea }: { area: ThemeAreaId; blocks: ThemeBlock[]; renderWidgetArea?: ChromeBlockProps['renderWidgetArea'] }) {
  return (
    <>
      {blocks.map((block) => (
        <BlockFrame key={block.id} block={block}>
          <ChromeBlock block={block} area={area} renderWidgetArea={renderWidgetArea} />
        </BlockFrame>
      ))}
    </>
  );
}

type Zone = RowZone;

/**
 * A header or footer row. With any block aligned explicitly, the blocks go into three zones, so
 * "Right" really means the right edge. It used to push the block with margin-left: auto, and two
 * right-aligned blocks (a menu and a search box) split the free space between them, leaving the
 * second one stranded in the middle or next to the logo. Rows where every block uses the theme
 * default render exactly as before.
 */
function RowBlocks({ area, blocks }: { area: ThemeAreaId; blocks: ThemeBlock[] }) {
  const visible = blocks.filter((block) => block.style.visible);
  if (!visible.some((block) => block.style.align !== 'inherit')) return <AreaBlocks area={area} blocks={blocks} />;
  const zones = rowZones(visible, document.documentElement.dir === 'rtl');
  const inZone = (zone: Zone) => visible.filter((_block, index) => zones[index] === zone);
  const center = inZone('center');
  return (
    <div className={`rwpt-zones${center.length ? ' rwpt-zones-centered' : ''}`}>
      {(['start', 'center', 'end'] as const).map((zone) => {
        const items = zone === 'center' ? center : inZone(zone);
        if (!items.length && zone === 'center') return null;
        return (
          <div key={zone} className={`rwpt-zone rwpt-zone-${zone}`}>
            <AreaBlocks area={area} blocks={items} />
          </div>
        );
      })}
    </div>
  );
}

/**
 * The header row while the menu is folded: left, center and right slots from the header's phone options. The logo goes
 * where Logo position says and the menu button to its side (at the outer edge); the other blocks sit beside the button,
 * or on the opposite side when the logo is centered or shares the button's side, so the row stays balanced.
 */
function CompactHeaderRow({ blocks, options }: { blocks: ThemeBlock[]; options: HeaderOptions }) {
  const rtl = document.documentElement.dir === 'rtl';
  const slotOf = (position: 'left' | 'center' | 'right'): Zone =>
    position === 'center' ? 'center' : (position === 'left') !== rtl ? 'start' : 'end';
  const opposite = (zone: Zone): Zone => (zone === 'start' ? 'end' : 'start');
  const brandSlot = slotOf(options.mobile_brand);
  const toggleSlot = slotOf(options.mobile_toggle);
  const otherSlot = brandSlot === 'center' || brandSlot === toggleSlot ? opposite(toggleSlot) : toggleSlot;
  const visible = blocks.filter((block) => block.style.visible);
  const slotFor = (block: ThemeBlock) => (block.type === 'site-logo' ? brandSlot : block.type === 'primary-menu' ? toggleSlot : otherSlot);
  const hasCenter = visible.some((block) => slotFor(block) === 'center');
  return (
    <div className={`rwpt-zones rwpt-zones-compact${hasCenter ? ' rwpt-zones-centered' : ''}`}>
      {(['start', 'center', 'end'] as const).map((zone) => {
        const items = visible.filter((block) => slotFor(block) === zone);
        // An empty slot is not drawn: with no centered block the row is two ends, and the logo gets all the room left.
        if (!items.length) return null;
        const menu = items.filter((block) => block.type === 'primary-menu');
        const rest = items.filter((block) => block.type !== 'primary-menu');
        return (
          <div key={zone} className={`rwpt-zone rwpt-zone-${zone}`}>
            <AreaBlocks area="header" blocks={zone === 'start' ? [...menu, ...rest] : [...rest, ...menu]} />
          </div>
        );
      })}
    </div>
  );
}

// Areas ------------------------------------------------------------------------------------------

const widthClass = (layout: string | undefined, base: string, wide: string, full: string) =>
  layout === 'full' ? full : layout === 'wide' ? wide : base;

/**
 * `device` is for the page builder's canvas, which previews a phone or tablet inside a wide window: it decides the
 * folded menu from the device instead of the window. The public site leaves it out.
 */
export function ThemeHeader({ layoutWidth, device }: { layoutWidth?: string; device?: 'desktop' | 'tablet' | 'mobile' }) {
  const { theme } = useTheme();
  const header = theme.layout.header;
  const options = header.options;
  const forced = device === undefined ? undefined
    : device === 'mobile' || options.collapse_at === 'always' || (device === 'tablet' && options.collapse_at !== 'phone');
  const compact = useCompactHeader(options.collapse_at, forced);
  const blocks = header.containers[0]?.blocks || [];
  // A menu hidden on phones cannot carry the action buttons there.
  const menu = blocks.find((block) => block.type === 'primary-menu' && block.style.visible && !block.style.hide_mobile);
  const actions = blocks.find((block) => block.type === 'header-actions' && block.style.visible);
  const actionsInMenu = compact && menu && actions && options.mobile_actions === 'menu' ? actions : null;
  const classes = [
    widthClass(layoutWidth, layoutStyles.header, layoutStyles.headerWide, layoutStyles.headerFull),
    'rwp-header rwpt-row',
    options.sticky ? 'rwpt-sticky' : '',
    compact ? `rwpt-compact rwpt-mobile-${options.mobile_menu} rwpt-mobile-align-${options.mobile_align}` : '',
  ].filter(Boolean).join(' ');
  return (
    <header className={classes}>
      <HeaderLayoutContext.Provider value={{ options, compact, actionsInMenu }}>
        {compact ? <CompactHeaderRow blocks={blocks} options={options} /> : <RowBlocks area="header" blocks={blocks} />}
      </HeaderLayoutContext.Provider>
      <UnplacedAreaCode area="header" />
    </header>
  );
}

export function ThemeFooter({ layoutWidth }: { layoutWidth?: string }) {
  const { theme } = useTheme();
  const { widgets } = useThemeChrome();
  const footer = theme.layout.footer;
  const footerClass = widthClass(layoutWidth, layoutStyles.footer, layoutStyles.footerWide, layoutStyles.footerFull);
  const columns = footer.containers.filter((container) => container.id !== 'bottom');
  const bottom = footer.containers.find((container) => container.id === 'bottom')?.blocks || [];

  // An empty widget area renders nothing, so it must not keep the (bordered) column row visible.
  const rendersSomething = (block: ThemeBlock) => block.style.visible
    && !(block.type === 'widget-area' && !(widgets?.[block.settings.source === 'footer' ? 'footer' : 'sidebar'] || []).length);
  const showColumns = columns.some((column) => column.blocks.some(rendersSomething));

  return (
    <>
      {showColumns && (
        <div className={`${footerClass} rwp-footer-columns`}>
          <div
            className={`${layoutStyles.footerWidgets} rwpt-footer-grid${columns.length > 1 ? ' rwpt-columns-fixed' : ''}`}
            style={{ '--rwpt-columns': columns.length } as CSSProperties}
          >
            {columns.map((column) => (
              <div key={column.id} className={`rwpt-footer-column rwpt-footer-${column.id}`}>
                <AreaBlocks area="footer" blocks={column.blocks} />
              </div>
            ))}
          </div>
        </div>
      )}
      <footer className={`${footerClass} rwp-footer rwpt-row`}>
        <RowBlocks area="footer" blocks={bottom} />
        <UnplacedAreaCode area="footer" />
      </footer>
    </>
  );
}

export function ThemeSidebarBlocks({ renderWidgetArea }: { renderWidgetArea?: ChromeBlockProps['renderWidgetArea'] }) {
  const { theme } = useTheme();
  return (
    <>
      <AreaBlocks area="sidebar" blocks={theme.layout.sidebar.containers[0]?.blocks || []} renderWidgetArea={renderWidgetArea} />
      <UnplacedAreaCode area="sidebar" />
    </>
  );
}

/**
 * The structural areas the site chrome owns. Comments and the home/archive index are rendered by
 * CommentSection and PublicHome, which have the data those blocks need, using BlockFrame.
 */
export default function ThemeLayoutRenderer({ area, layoutWidth, renderWidgetArea }: {
  area: 'header' | 'footer' | 'sidebar';
  layoutWidth?: string;
  renderWidgetArea?: ChromeBlockProps['renderWidgetArea'];
}) {
  if (area === 'header') return <ThemeHeader layoutWidth={layoutWidth} />;
  if (area === 'footer') return <ThemeFooter layoutWidth={layoutWidth} />;
  return <ThemeSidebarBlocks renderWidgetArea={renderWidgetArea} />;
}
