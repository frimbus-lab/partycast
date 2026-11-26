// The highlighting worker's entry point. Grammars run here, off the main thread, so a
// block that takes too long only stalls this worker, which the Highlighter then
// terminates (highlighter.ts).

import { answer } from './highlight';
import type { HighlightJob, WorkerMessage } from './highlight-messages';

/** The worker's global scope; the renderer's TypeScript library describes a window. */
const scope = self as unknown as {
  onmessage: ((event: MessageEvent<HighlightJob>) => void) | null;
  postMessage(message: WorkerMessage): void;
};

scope.onmessage = (event) => scope.postMessage(answer(event.data));
scope.postMessage({ type: 'ready' });
