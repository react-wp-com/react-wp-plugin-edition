import { getOption, updateOption } from './db';

export type WidgetType =
  | 'search' | 'recent-posts' | 'categories' | 'text' | 'menu' | 'login'
  | 'pages' | 'tags' | 'recent-comments' | 'links' | 'social' | 'contact' | 'image' | 'cta' | 'about';

export interface Widget {
  id: string;
  type: WidgetType;
  title: string;
  settings: Record<string, string | number | boolean>;
}

/** `sidebar` is the page sidebar; the name is older than `post_sidebar` and stays so saved widgets keep working. */
export type WidgetAreaId = 'sidebar' | 'post_sidebar' | 'footer';

export type WidgetAreas = Record<WidgetAreaId, Widget[]>;

export const widgetAreasOption = 'rwp_widget_areas';

export const areaLabels: Record<WidgetAreaId, string> = {
  sidebar: 'Page Sidebar',
  post_sidebar: 'Post Sidebar',
  footer: 'Footer',
};

export const socialNetworks = [
  { key: 'facebook', label: 'Facebook' },
  { key: 'instagram', label: 'Instagram' },
  { key: 'x', label: 'X (Twitter)' },
  { key: 'linkedin', label: 'LinkedIn' },
  { key: 'youtube', label: 'YouTube' },
  { key: 'tiktok', label: 'TikTok' },
  { key: 'github', label: 'GitHub' },
];

export const widgetTypes: Array<{ type: WidgetType; label: string; description: string; defaults: Widget['settings'] }> = [
  { type: 'search', label: 'Search', description: 'A search box for posts.', defaults: { placeholder: 'Search posts…' } },
  { type: 'recent-posts', label: 'Recent Posts', description: 'Links to your latest posts.', defaults: { count: 5 } },
  { type: 'categories', label: 'Categories', description: 'A list of categories.', defaults: { showCounts: true } },
  { type: 'text', label: 'Text / HTML', description: 'Free-form rich content.', defaults: { content: '' } },
  { type: 'menu', label: 'Navigation Menu', description: 'One of the menus from the Menus tab.', defaults: { menuId: '' } },
  { type: 'login', label: 'Login / account', description: 'Sign in button, or account details when signed in.', defaults: { label: '', style: 'button' } },
  { type: 'pages', label: 'Pages', description: 'Links to your published pages.', defaults: { count: 10 } },
  { type: 'tags', label: 'Tag Cloud', description: 'The tags used on your posts and pages.', defaults: { count: 20 } },
  { type: 'recent-comments', label: 'Recent Comments', description: 'The latest approved comments.', defaults: { count: 5 } },
  { type: 'links', label: 'Links', description: 'Your own list of links.', defaults: { links: '' } },
  { type: 'social', label: 'Social Links', description: 'Links to your social profiles.', defaults: {} },
  { type: 'contact', label: 'Contact Info', description: 'Address, phone, email and opening hours.', defaults: { address: '', phone: '', email: '', hours: '' } },
  { type: 'image', label: 'Image', description: 'A picture with an optional link and caption.', defaults: { src: '', alt: '', link: '', caption: '' } },
  { type: 'cta', label: 'Call to Action', description: 'A short message with a button.', defaults: { text: '', button: '', url: '' } },
  { type: 'about', label: 'About', description: 'A photo, name and short introduction.', defaults: { image: '', name: '', bio: '', link: '' } },
];

export const emptyAreas: WidgetAreas = { sidebar: [], post_sidebar: [], footer: [] };

const isWidget = (value: unknown): value is Widget => {
  if (!value || typeof value !== 'object') return false;
  const widget = value as Widget;
  return typeof widget.id === 'string'
    && typeof widget.type === 'string'
    && widgetTypes.some((item) => item.type === widget.type);
};

const readArea = (value: unknown): Widget[] =>
  Array.isArray(value)
    ? value.filter(isWidget).map((widget) => ({ ...widget, title: widget.title || '', settings: widget.settings || {} }))
    : [];

export const loadWidgetAreas = async (): Promise<WidgetAreas> => {
  const stored = await getOption<unknown>(widgetAreasOption, null);
  if (!stored || typeof stored !== 'object') return emptyAreas;
  const value = stored as Record<string, unknown>;
  return { sidebar: readArea(value.sidebar), post_sidebar: readArea(value.post_sidebar), footer: readArea(value.footer) };
};

export const saveWidgetAreas = async (areas: WidgetAreas): Promise<void> => {
  const saved = await updateOption(widgetAreasOption, areas);
  if (!saved) throw new Error('Widgets could not be saved. Check that your role can manage settings.');
};

export const createWidget = (type: WidgetType): Widget => {
  const definition = widgetTypes.find((item) => item.type === type);
  return {
    id: `${type}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    type,
    title: definition?.label || type,
    settings: { ...(definition?.defaults || {}) },
  };
};
