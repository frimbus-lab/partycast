// The real index.html in jsdom's document, for tests of the view.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// Vitest runs in the package's directory.
const PAGE = readFileSync(join(process.cwd(), 'index.html'), 'utf8');

/** Replaces the document with index.html, without running its script. */
export function loadPage(): void {
  const html = PAGE.replace(/^<!doctype html>\s*/i, '');
  const match = /<html[^>]*>([\s\S]*)<\/html>/i.exec(html);
  document.documentElement.innerHTML = match?.[1] ?? '';
}
