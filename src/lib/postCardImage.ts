/**
 * The featured image on post cards (Blog, home feed, archives). A page's featured image is its `og_image`, and its
 * alt text is `featured_image_alt` (the 20261214 migration). A database without that column still answers: the query
 * is asked again without it, so cards keep working before the migration is run.
 */

/** Columns to add to a posts query: the image and its alt text. */
const IMAGE_COLUMNS = [',og_image,featured_image_alt', ',og_image', ''];

/** Runs `run(extraColumns)` with the image columns, falling back when the database lacks one of them. */
export async function withCardImage<R extends { error: { message: string } | null }>(run: (extraColumns: string) => PromiseLike<R>): Promise<R> {
  let result = await run(IMAGE_COLUMNS[0]);
  for (const extra of IMAGE_COLUMNS.slice(1)) {
    if (!result.error || !/og_image|featured_image_alt/.test(result.error.message)) break;
    result = await run(extra);
  }
  return result;
}

/** An address that is safe to put in an <img src>: http(s) or a path on this site. Anything else is dropped. */
export function cardImageUrl(value: unknown): string {
  const url = typeof value === 'string' ? value.trim() : '';
  return /^(https?:\/\/|\/(?!\/))/i.test(url) ? url : '';
}
