import { useEffect, useState } from 'react';
import type { Tag } from '../lib/tags';
import styles from './PublicHome.module.css';

/** The clickable tags under a post or page. Draws nothing when there are none. */
export default function PageTags({ pageId }: { pageId: number }) {
  const [tags, setTags] = useState<Tag[]>([]);
  useEffect(() => {
    let active = true;
    setTags([]);
    // Loaded on demand: the first visit's download has a size budget (check:bundle).
    void import('../lib/tags').then((lib) => lib.tagsOfPage(pageId)).then((found) => { if (active) setTags(found); }).catch(() => {});
    return () => { active = false; };
  }, [pageId]);
  if (!tags.length) return null;
  return (
    <ul className={`${styles.tags} rwp-tags`} aria-label="Tags">
      {tags.map((tag) => <li key={tag.id}><a href={`/tag/${tag.slug}`} rel="tag">{tag.name}</a></li>)}
    </ul>
  );
}
