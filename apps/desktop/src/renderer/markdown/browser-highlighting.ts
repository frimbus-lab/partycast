// The real highlighting, built by the composition root (main.tsx): a module worker that
// Vite bundles with the grammars, and visibility from an IntersectionObserver. Neither
// exists under jsdom, so the end-to-end suites cover this file.

import type { Clock } from '../connection/ports';
import type { WorkerMessage } from './highlight-messages';
import { Highlighter, type SpawnWorker } from './highlighter';
import type { Highlighting } from './useHighlight';

export function browserHighlighting(clock: Clock): Highlighting {
  const highlighter = new Highlighter({ spawn: spawnWorker, clock });
  return { peek: highlighter.peek, request: highlighter.request, whenVisible };
}

const spawnWorker: SpawnWorker = (events) => {
  const worker = new Worker(new URL('./highlight-worker.ts', import.meta.url), {
    type: 'module',
    name: 'highlight',
  });
  worker.onmessage = (event: MessageEvent<WorkerMessage>) => events.message(event.data);
  worker.onerror = () => events.error();
  return { post: (job) => worker.postMessage(job), terminate: () => worker.terminate() };
};

function whenVisible(element: Element, visible: () => void): () => void {
  const observer = new IntersectionObserver((entries) => {
    if (entries.some((entry) => entry.isIntersecting)) {
      observer.disconnect();
      visible();
    }
  });
  observer.observe(element);
  return () => observer.disconnect();
}
