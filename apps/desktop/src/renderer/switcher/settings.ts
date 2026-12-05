// Matching settings by words, for the User Settings search and the quick switcher: every
// word typed must start a word of the setting's label or extra words, or appear inside
// them, ignoring accents and case. Word starts score above words found inside, and the
// label above the extra words. Typing more can only narrow the matches. Pure.

import { fold } from '../chat/mentions/mention-match';
import type { SettingId } from '../settings/search/catalog';

/** A setting as the search sees it, in the current language. */
export interface SearchableSetting {
  readonly id: SettingId;
  readonly label: string;
  /** Other words people may type for it, separated by commas. */
  readonly words: string;
  /** The section's name, shown beside it. */
  readonly section: string;
}

/** What a typed word scores when it starts a word of the text, or is inside it. */
const LABEL = { start: 4, inside: 2 } as const;
const WORDS = { start: 3, inside: 1 } as const;

/** What one typed word scores against one text, or 0 if it is not there. */
function partScore(part: string, text: string, weights: typeof LABEL | typeof WORDS): number {
  if (text.split(/[^\p{L}\p{N}]+/u).some((word) => word.startsWith(part))) {
    return weights.start;
  }
  return text.includes(part) ? weights.inside : 0;
}

/** How well `query` matches the setting, higher is better; `undefined` if it does not. */
export function settingScore(query: string, setting: SearchableSetting): number | undefined {
  const parts = fold(query).split(/\s+/u).filter(Boolean);
  const label = fold(setting.label);
  const words = fold(setting.words);
  let score = 0;
  for (const part of parts) {
    const best = Math.max(partScore(part, label, LABEL), partScore(part, words, WORDS));
    if (best === 0) {
      return undefined;
    }
    score += best;
  }
  return score;
}

/** The settings `query` matches, best first, then in the order given. */
export function rankSettings<T extends SearchableSetting>(
  settings: readonly T[],
  query: string,
): T[] {
  return settings
    .map((setting, order) => ({ setting, order, score: settingScore(query, setting) }))
    .filter(
      (entry): entry is { setting: T; order: number; score: number } => entry.score !== undefined,
    )
    .sort((a, b) => b.score - a.score || a.order - b.order)
    .map((entry) => entry.setting);
}
