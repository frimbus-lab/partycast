// A code block's colours, asked for once the block comes into view and kept by the
// highlighter (highlighter.ts), so the block shows plain until they arrive.

import { createContext, type RefObject, useContext, useEffect, useReducer } from 'react';

import type { HighlightTree } from './highlight-messages';
import type { Highlighter } from './highlighter';

export interface Highlighting extends Pick<Highlighter, 'peek' | 'request'> {
  /** Calls `visible` once, when `element` comes into view; the result stops watching. */
  whenVisible(element: Element, visible: () => void): () => void;
}

/** Highlighting for message views; without it, code shows plain. */
export const HighlightingContext = createContext<Highlighting | undefined>(undefined);

/** Where a block with a language stands, and its tree once coloured. */
export interface BlockHighlight {
  readonly status?: 'pending' | 'plain' | 'done';
  readonly tree?: HighlightTree;
}

export function useHighlight(
  block: RefObject<Element | null>,
  code: string,
  language: string | undefined,
): BlockHighlight {
  const highlighting = useContext(HighlightingContext);
  const [, settled] = useReducer((count: number) => count + 1, 0);
  const known = language === undefined ? undefined : highlighting?.peek(code, language);
  useEffect(() => {
    const element = block.current;
    if (!highlighting || language === undefined || known !== undefined || !element) {
      return undefined;
    }
    let live = true;
    const show = () => live && settled();
    const stop = highlighting.whenVisible(element, () => {
      highlighting.request(code, language).then(show, show);
    });
    return () => {
      live = false;
      stop();
    };
  }, [block, highlighting, code, language, known]);
  if (!highlighting || language === undefined) {
    return {};
  }
  return known === undefined
    ? { status: 'pending' }
    : known
      ? { status: 'done', tree: known }
      : { status: 'plain' };
}
