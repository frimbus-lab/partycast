// Highlighting for component tests: the real grammars and Highlighter, with a worker that
// answers in the same thread, and every block counting as in view at once.

import { answer } from '../markdown/highlight';
import { Highlighter, type SpawnWorker } from '../markdown/highlighter';
import type { Highlighting } from '../markdown/useHighlight';
import { FakeClock } from './clock';

export function inProcessHighlighting(): Highlighting {
  // A clock of its own, which no test advances, so no block ever runs out of time.
  const highlighter = new Highlighter({ spawn: inProcessWorker, clock: new FakeClock() });
  return {
    peek: highlighter.peek,
    request: highlighter.request,
    whenVisible: (_element, visible) => {
      visible();
      return () => undefined;
    },
  };
}

const inProcessWorker: SpawnWorker = (events) => {
  queueMicrotask(() => events.message({ type: 'ready' }));
  return {
    post: (job) => queueMicrotask(() => events.message(answer(job))),
    terminate: () => undefined,
  };
};
