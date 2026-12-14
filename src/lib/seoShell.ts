/**
 * The server writes a public page as plain HTML after #root (server/seoContent.mjs) so crawlers and the first paint
 * have it at once. index.html keeps that copy visible, and the app hidden, until this class is on <html>. Call it
 * when the app has drawn the page it was asked for; index.html also adds it after six seconds, so a failed load
 * never leaves the app hidden.
 */
export function markAppReady(): void {
  if (typeof document !== 'undefined') document.documentElement.classList.add('rwp-app-ready');
}
