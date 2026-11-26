// What the renderer and the highlighting worker (highlight-worker.ts) send each other.
// Types only, so importing them never pulls the grammars into the main bundle.

import type { HighlightTree } from './highlight';

export type { HighlightTree };

/** One code block to colour; `id` matches the answer to it. */
export interface HighlightJob {
  readonly id: number;
  readonly code: string;
  readonly language: string;
}

/** `ready` once the grammars are loaded, then one `done` per job, in order. */
export type WorkerMessage =
  | { readonly type: 'ready' }
  | { readonly type: 'done'; readonly id: number; readonly tree: HighlightTree | undefined };
