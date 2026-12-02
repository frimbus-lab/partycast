// Syntax colouring for code blocks, as Discord does it: highlight.js grammars, through
// lowlight, which returns a tree of token spans rather than HTML. A block's language
// name is only a hint (docs/spec/chat.md §6.1): one outside this curated set, which keeps
// the bundle small, shows the code plain. Names and aliases match case-insensitively.
// This runs only in the highlighting worker (highlight-worker.ts); see highlighter.ts.

import bash from 'highlight.js/lib/languages/bash';
import c from 'highlight.js/lib/languages/c';
import cpp from 'highlight.js/lib/languages/cpp';
import csharp from 'highlight.js/lib/languages/csharp';
import css from 'highlight.js/lib/languages/css';
import diff from 'highlight.js/lib/languages/diff';
import dockerfile from 'highlight.js/lib/languages/dockerfile';
import go from 'highlight.js/lib/languages/go';
import ini from 'highlight.js/lib/languages/ini';
import java from 'highlight.js/lib/languages/java';
import javascript from 'highlight.js/lib/languages/javascript';
import json from 'highlight.js/lib/languages/json';
import kotlin from 'highlight.js/lib/languages/kotlin';
import lua from 'highlight.js/lib/languages/lua';
import markdown from 'highlight.js/lib/languages/markdown';
import php from 'highlight.js/lib/languages/php';
import powershell from 'highlight.js/lib/languages/powershell';
import python from 'highlight.js/lib/languages/python';
import ruby from 'highlight.js/lib/languages/ruby';
import rust from 'highlight.js/lib/languages/rust';
import scss from 'highlight.js/lib/languages/scss';
import sql from 'highlight.js/lib/languages/sql';
import swift from 'highlight.js/lib/languages/swift';
import typescript from 'highlight.js/lib/languages/typescript';
import xml from 'highlight.js/lib/languages/xml';
import yaml from 'highlight.js/lib/languages/yaml';
import { createLowlight } from 'lowlight';

import type { HighlightJob, WorkerMessage } from './highlight-messages';

// Each grammar also brings its own aliases: js, jsx, ts, tsx, py, rb, rs, golang, kt,
// h, cc, c++, hpp, cs, c#, yml, toml (ini), sh, zsh, ps1, pwsh, html, svg, md, patch,
// docker and more.
const lowlight = createLowlight({
  bash,
  c,
  cpp,
  csharp,
  css,
  diff,
  dockerfile,
  go,
  ini,
  java,
  javascript,
  json,
  kotlin,
  lua,
  markdown,
  php,
  powershell,
  python,
  ruby,
  rust,
  scss,
  sql,
  swift,
  typescript,
  xml,
  yaml,
});
// People write commands, not prompt transcripts, under `shell` and `console`.
lowlight.registerAlias({ bash: ['shell', 'console'] });

/** The highlighted code: text and nested spans whose classes name token kinds. */
export type HighlightTree = ReturnType<typeof lowlight.highlight>;

/** `code` as a token tree, or nothing when `language` is missing or not in the set. */
export function highlight(code: string, language: string | undefined): HighlightTree | undefined {
  return language !== undefined && lowlight.registered(language)
    ? lowlight.highlight(language, code)
    : undefined;
}

/**
 * Compiles `language`'s grammar, which highlight.js does on its first use; a block's
 * deadline starts after it, since it costs the same for any code (highlighter.ts).
 */
export function prepare(language: string): void {
  try {
    highlight('', language);
  } catch {
    // The block itself fails the same way and shows plain (`answer`).
  }
}

/** The worker's reply to `job`. Code a grammar fails on (lowlight throws) shows plain. */
export function answer(job: HighlightJob, colour = highlight): WorkerMessage {
  try {
    return { type: 'done', id: job.id, tree: colour(job.code, job.language) };
  } catch {
    return { type: 'done', id: job.id, tree: undefined };
  }
}
