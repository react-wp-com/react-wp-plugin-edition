/**
 * Tags on posts and pages: the `post_tag` taxonomy (rwp_terms + rwp_term_relationships).
 * Products keep their own tags (Shop → Tags); the two meet by slug, so /tag/:slug and the site
 * search show posts, pages and products together. A site without the shop has no shop tables:
 * every product lookup then answers with nothing.
 */
import { client } from './db';

/** `noindex` is missing on a database that has not had the column added yet. */
export interface Tag { id: string; name: string; slug: string; description: string; noindex?: boolean }
export interface TagWithCount extends Tag { count: number }
export interface TaggedProduct { id: string; name: string; slug: string }

const COLUMNS = 'id,name,slug,description';
/** % and _ are ilike wildcards; a person typing them means the characters. */
const likePattern = (value: string) => `%${value.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;

export const tagSlug = (value: string) =>
  value.toLowerCase().trim().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^\p{Letter}\p{Number}\s_-]/gu, '').replace(/[\s_-]+/g, '-').replace(/^-+|-+$/g, '');

export async function listTags(): Promise<Tag[]> {
  const { data, error } = await client.from('rwp_terms').select('*').eq('taxonomy', 'post_tag').order('name').limit(2000);
  if (error) throw error;
  return (data || []) as Tag[];
}

/** Every tag with how many posts and pages carry it (drafts included, as the admin sees them). */
export async function listTagsWithCounts(): Promise<TagWithCount[]> {
  const [tags, { data, error }] = await Promise.all([listTags(), client.from('rwp_term_relationships').select('term_id').limit(10000)]);
  if (error) throw error;
  const counts = new Map<string, number>();
  ((data || []) as Array<{ term_id: string }>).forEach((row) => counts.set(row.term_id, (counts.get(row.term_id) || 0) + 1));
  return tags.map((tag) => ({ ...tag, count: counts.get(tag.id) || 0 }));
}

export async function tagBySlug(slug: string): Promise<Tag | null> {
  const { data } = await client.from('rwp_terms').select(COLUMNS).eq('taxonomy', 'post_tag').eq('slug', slug).maybeSingle();
  return (data as Tag | null) ?? null;
}

async function objectIds(termIds: string[]): Promise<number[]> {
  if (!termIds.length) return [];
  const { data } = await client.from('rwp_term_relationships').select('object_id').in('term_id', termIds).limit(5000);
  return [...new Set(((data || []) as Array<{ object_id: number }>).map((row) => row.object_id))];
}

/** The posts and pages carrying one tag (row level security still decides which of them a visitor reads). */
export const pageIdsForTag = (termId: string) => objectIds([termId]);

/** The posts and pages whose tags' names contain `term`: the tag half of a search. */
export async function pageIdsMatchingTags(term: string): Promise<number[]> {
  const { data } = await client.from('rwp_terms').select('id').eq('taxonomy', 'post_tag').ilike('name', likePattern(term)).limit(50);
  return objectIds(((data || []) as Array<{ id: string }>).map((row) => row.id));
}

export async function tagsOfPage(pageId: number | string): Promise<Tag[]> {
  const { data: links, error } = await client.from('rwp_term_relationships').select('term_id,term_order').eq('object_id', pageId).order('term_order');
  if (error) throw error;
  const ids = ((links || []) as Array<{ term_id: string }>).map((row) => row.term_id);
  if (!ids.length) return [];
  const { data } = await client.from('rwp_terms').select(COLUMNS).eq('taxonomy', 'post_tag').in('id', ids);
  const byId = new Map(((data || []) as Tag[]).map((tag) => [tag.id, tag]));
  return ids.flatMap((id) => byId.get(id) ?? []);
}

async function productsOfShopTags(tagIds: string[], limit: number): Promise<TaggedProduct[]> {
  if (!tagIds.length) return [];
  const { data: links } = await client.from('shop_product_tags').select('product_id').in('tag_id', tagIds).limit(1000);
  const ids = [...new Set(((links || []) as Array<{ product_id: string }>).map((row) => row.product_id))];
  if (!ids.length) return [];
  const { data } = await client.from('shop_products').select('id,name,slug').in('id', ids).eq('status', 'publish').order('name').limit(limit);
  return (data || []) as TaggedProduct[];
}

/** Published products carrying the shop tag with this slug, and that tag's name. */
export async function productsForTag(slug: string): Promise<{ name: string; products: TaggedProduct[] }> {
  try {
    const { data } = await client.from('shop_tags').select('id,name').eq('slug', slug).maybeSingle();
    const tag = data as { id: string; name: string } | null;
    return tag ? { name: tag.name, products: await productsOfShopTags([tag.id], 48) } : { name: '', products: [] };
  } catch {
    return { name: '', products: [] };
  }
}

export async function productsMatchingTags(term: string, limit = 24): Promise<TaggedProduct[]> {
  try {
    const { data } = await client.from('shop_tags').select('id').ilike('name', likePattern(term)).limit(50);
    return await productsOfShopTags(((data || []) as Array<{ id: string }>).map((row) => row.id), limit);
  } catch {
    return [];
  }
}

/** Moves everything tagged `sourceId` to `targetId`, then removes the source tag. */
export async function mergeTags(sourceId: string, targetId: string): Promise<void> {
  if (sourceId === targetId) throw new Error('Choose two different tags.');
  const [source, target] = await Promise.all([objectIds([sourceId]), objectIds([targetId])]);
  const already = new Set(target);
  const moving = source.filter((id) => !already.has(id));
  if (moving.length) {
    const { error } = await client.from('rwp_term_relationships').insert(moving.map((id) => ({ object_id: id, term_id: targetId })));
    if (error) throw error;
  }
  // Deleting the term removes its old assignments with it.
  const { data, error } = await client.from('rwp_terms').delete().eq('id', sourceId).select('id');
  if (error) throw error;
  if (!(data as unknown[] | null)?.length) throw new Error('The database skipped the delete. Managing tags needs the manage_categories capability.');
}
