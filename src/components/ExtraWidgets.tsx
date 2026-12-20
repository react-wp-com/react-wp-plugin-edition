import { useEffect, useState } from 'react';
import { client } from '../lib/db';
import { socialNetworks, type Widget } from '../lib/widgets';
import { isSafeContentUrl } from '../lib/htmlSanitizer';
import { listTagsWithCounts, type TagWithCount } from '../lib/tags';
import styles from './PublicHome.module.css';
import { useTranslation } from '../context/I18nContext';

/** A typed-in address, or '' when it is blank or could run script. */
const link = (value: unknown, image = false) => {
  const url = String(value ?? '').trim();
  return url && isSafeContentUrl(url, { image }) ? url : '';
};
const setting = (widget: Widget, key: string) => String(widget.settings[key] ?? '').trim();
const limitOf = (widget: Widget, fallback: number) => Math.min(50, Math.max(1, Number(widget.settings.count) || fallback));
const lineBreaks = { whiteSpace: 'pre-line' } as const;

function PagesWidget({ widget }: { widget: Widget }) {
  const { t } = useTranslation();
  const [pages, setPages] = useState<Array<{ id: number; title: string; slug: string }>>([]);
  const limit = limitOf(widget, 10);
  useEffect(() => {
    client
      .from('pages')
      .select('id,title,slug,is_site_template')
      .eq('status', 'published')
      .eq('is_post', false)
      .order('title')
      .limit(limit)
      .then(({ data }) => setPages(((data || []) as Array<{ id: number; title: string; slug: string; is_site_template?: boolean }>)
        .filter((page) => !page.is_site_template)));
  }, [limit]);

  if (!pages.length) return <p className={styles.muted}>{t('widgets.noPages', 'No pages yet.')}</p>;
  return <ul>{pages.map((page) => <li key={page.id}><a href={`/${page.slug}`}>{page.title}</a></li>)}</ul>;
}

function TagsWidget({ widget }: { widget: Widget }) {
  const { t } = useTranslation();
  const [tags, setTags] = useState<TagWithCount[]>([]);
  const limit = limitOf(widget, 20);
  useEffect(() => {
    listTagsWithCounts()
      .then((all) => setTags(all.filter((tag) => tag.count > 0).sort((a, b) => b.count - a.count).slice(0, limit)))
      .catch(() => setTags([]));
  }, [limit]);

  if (!tags.length) return <p className={styles.muted}>{t('widgets.noTags', 'No tags yet.')}</p>;
  return <p className={styles.tagCloud}>{tags.map((tag) => <a key={tag.id} href={`/tag/${encodeURIComponent(tag.slug)}`}>{tag.name}</a>)}</p>;
}

interface RecentComment { id: number; page_id: number; author_name: string | null; content: string }

function RecentCommentsWidget({ widget }: { widget: Widget }) {
  const { t } = useTranslation();
  const [items, setItems] = useState<Array<RecentComment & { title: string; slug: string }>>([]);
  const limit = limitOf(widget, 5);
  useEffect(() => {
    const load = async () => {
      // Never select author_email here: this is public.
      const { data } = await client.from('comments').select('id,page_id,author_name,content')
        .eq('status', 'approved').order('created_at', { ascending: false }).limit(limit);
      const comments = (data || []) as RecentComment[];
      if (!comments.length) return setItems([]);
      const { data: pages } = await client.from('pages').select('id,title,slug')
        .eq('status', 'published').in('id', comments.map((comment) => comment.page_id));
      const byId = new Map(((pages || []) as Array<{ id: number; title: string; slug: string }>).map((page) => [page.id, page]));
      setItems(comments.flatMap((comment) => {
        const page = byId.get(comment.page_id);
        return page ? [{ ...comment, title: page.title, slug: page.slug }] : [];
      }));
    };
    void load();
  }, [limit]);

  if (!items.length) return <p className={styles.muted}>{t('widgets.noComments', 'No comments yet.')}</p>;
  return (
    <ul>
      {items.map((item) => {
        const text = item.content.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
        return (
          <li key={item.id}>
            <a href={`/${item.slug}`}>{item.author_name ? `${item.author_name} — ${item.title}` : item.title}</a>
            <div className={styles.muted}>{text.length > 80 ? `${text.slice(0, 80)}…` : text}</div>
          </li>
        );
      })}
    </ul>
  );
}

function LinksWidget({ widget }: { widget: Widget }) {
  const links = setting(widget, 'links').split('\n').flatMap((line) => {
    const [first, ...rest] = line.split('|');
    const label = first.trim();
    const url = link(rest.length ? rest.join('|') : first);
    return label && url ? [{ label, url }] : [];
  });
  return <ul>{links.map((item, index) => <li key={index}><a href={item.url}>{item.label}</a></li>)}</ul>;
}

function SocialWidget({ widget }: { widget: Widget }) {
  return (
    <ul>
      {socialNetworks.map((network) => {
        const url = link(widget.settings[network.key]);
        return url ? <li key={network.key}><a href={url} target="_blank" rel="noopener noreferrer">{network.label}</a></li> : null;
      })}
    </ul>
  );
}

function ContactWidget({ widget }: { widget: Widget }) {
  const address = setting(widget, 'address');
  const phone = setting(widget, 'phone');
  const email = setting(widget, 'email');
  const hours = setting(widget, 'hours');
  return (
    <ul>
      {address && <li style={lineBreaks}>{address}</li>}
      {phone && <li><a href={`tel:${phone.replace(/[^+\d]/g, '')}`} dir="ltr">{phone}</a></li>}
      {email && <li><a href={`mailto:${email}`}>{email}</a></li>}
      {hours && <li style={lineBreaks}>{hours}</li>}
    </ul>
  );
}

function ImageWidget({ widget }: { widget: Widget }) {
  const src = link(widget.settings.src, true);
  if (!src) return null;
  const href = link(widget.settings.link);
  const caption = setting(widget, 'caption');
  const image = <img className={styles.widgetImage} src={src} alt={setting(widget, 'alt')} loading="lazy" decoding="async" />;
  return (
    <figure className={styles.widgetFigure}>
      {href ? <a href={href}>{image}</a> : image}
      {caption && <figcaption className={styles.muted}>{caption}</figcaption>}
    </figure>
  );
}

function CtaWidget({ widget }: { widget: Widget }) {
  const text = setting(widget, 'text');
  const label = setting(widget, 'button');
  const url = link(widget.settings.url);
  return (
    <>
      {text && <p style={lineBreaks}>{text}</p>}
      {label && url && <a className={styles.widgetButton} href={url}>{label}</a>}
    </>
  );
}

function AboutWidget({ widget }: { widget: Widget }) {
  const { t } = useTranslation();
  const image = link(widget.settings.image, true);
  const name = setting(widget, 'name');
  const bio = setting(widget, 'bio');
  const more = link(widget.settings.link);
  return (
    <>
      {image && <img className={styles.widgetAvatar} src={image} alt={name} loading="lazy" decoding="async" />}
      {name && <p><strong>{name}</strong></p>}
      {bio && <p style={lineBreaks}>{bio}</p>}
      {more && <a href={more}>{t('widgets.readMore', 'Read more')}</a>}
    </>
  );
}

export default function ExtraWidget({ widget }: { widget: Widget }) {
  switch (widget.type) {
    case 'pages': return <PagesWidget widget={widget} />;
    case 'tags': return <TagsWidget widget={widget} />;
    case 'recent-comments': return <RecentCommentsWidget widget={widget} />;
    case 'links': return <LinksWidget widget={widget} />;
    case 'social': return <SocialWidget widget={widget} />;
    case 'contact': return <ContactWidget widget={widget} />;
    case 'image': return <ImageWidget widget={widget} />;
    case 'cta': return <CtaWidget widget={widget} />;
    case 'about': return <AboutWidget widget={widget} />;
    default: return null;
  }
}
