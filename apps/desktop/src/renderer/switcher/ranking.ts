// What the quick switcher offers for a query: joined servers and their text and voice
// channels, matched fuzzily (the query's characters in order, ignoring accents and case),
// best match first. Among equal matches, channels with mentions come first, then unread
// ones, then rail and channel order; with no query, that is the order of everything.
// Settings match by words instead (settings.ts), and come after every place. Pure.

import { fold } from '../chat/mentions/mention-match';
import { rankSettings, type SearchableSetting } from './settings';

export interface SwitcherItem {
  readonly kind: 'server' | 'channel' | 'voice';
  readonly origin: string;
  readonly channelId?: number;
  /** The channel's name, or the server's for a server. */
  readonly name: string;
  /** The server's name, shown beside a channel. */
  readonly server: string;
  readonly unread: boolean;
  readonly mentions: number;
}

/** Items shown at once, at most. */
export const MAX_RESULTS = 20;

/**
 * How well `query` matches `name`, higher is better, or `undefined` if its characters do
 * not all appear in order. Matches at the start, at word starts and in runs score more.
 */
export function fuzzyScore(query: string, name: string): number | undefined {
  const wanted = [...fold(query.trim())];
  const text = [...fold(name)];
  if (wanted.length === 0) {
    return 0;
  }
  let score = 0;
  let from = 0;
  let previous = -2;
  for (const character of wanted) {
    const index = text.indexOf(character, from);
    if (index === -1) {
      return undefined;
    }
    const wordStart = index === 0 || /[\s\-_.]/u.test(text[index - 1] ?? '');
    score += 1 + (index === previous + 1 ? 2 : 0) + (wordStart ? 3 : 0) + (index === 0 ? 2 : 0);
    previous = index;
    from = index + 1;
  }
  return score;
}

/** Unread with mentions, then unread, then read. */
function urgency(item: SwitcherItem): number {
  if (item.mentions > 0) {
    return 2;
  }
  return item.unread ? 1 : 0;
}

export function rankItems(items: readonly SwitcherItem[], query: string): SwitcherItem[] {
  return items
    .map((item, order) => ({ item, order, score: fuzzyScore(query, item.name) }))
    .filter(
      (entry): entry is { item: SwitcherItem; order: number; score: number } =>
        entry.score !== undefined,
    )
    .sort((a, b) => b.score - a.score || urgency(b.item) - urgency(a.item) || a.order - b.order)
    .slice(0, MAX_RESULTS)
    .map((entry) => entry.item);
}

/** The kinds of result a leading character narrows the switcher to. */
export type SwitcherKind = SwitcherItem['kind'] | 'setting';

export const PREFIXES: Readonly<Record<string, SwitcherKind>> = {
  '#': 'channel',
  '!': 'voice',
  '*': 'server',
  '>': 'setting',
};

/** The kind a query's first character narrows to, if it is a prefix, and the rest. */
export function parseQuery(query: string): { readonly kind?: SwitcherKind; readonly text: string } {
  const trimmed = query.trimStart();
  const kind = PREFIXES[trimmed.charAt(0)];
  return kind ? { kind, text: trimmed.slice(1) } : { text: query };
}

/** A setting among the switcher's results. */
export interface SettingResult extends SearchableSetting {
  readonly kind: 'setting';
}

export type SwitcherResult = SwitcherItem | SettingResult;

/** Characters typed before settings join the results without a prefix. */
export const SETTINGS_FROM = 2;

export interface SwitcherSources {
  readonly places: readonly SwitcherItem[];
  readonly settings: readonly SearchableSetting[];
}

/**
 * Places, then settings, at most `MAX_RESULTS`. A prefix keeps one kind; without one,
 * settings join once `SETTINGS_FROM` characters are typed, below every place that
 * matches, so a single letter does not bury the channels under settings.
 */
export function rankSwitcher(sources: SwitcherSources, query: string): SwitcherResult[] {
  const { kind, text } = parseQuery(query);
  const places =
    kind === 'setting'
      ? []
      : rankItems(
          kind ? sources.places.filter((item) => item.kind === kind) : sources.places,
          text,
        );
  const wantSettings =
    kind === 'setting' || (kind === undefined && text.trim().length >= SETTINGS_FROM);
  const settings = wantSettings ? rankSettings(sources.settings, text) : [];
  const found: SwitcherResult[] = [
    ...places,
    ...settings.map((setting): SettingResult => ({ ...setting, kind: 'setting' })),
  ];
  return found.slice(0, MAX_RESULTS);
}
