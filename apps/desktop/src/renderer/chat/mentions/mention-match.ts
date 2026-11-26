// Suggestions for `@` in the composer: members whose nickname matches what follows the
// `@`, best first. A nickname that starts with the query beats one with a word that
// starts with it, which beats one that merely contains it; then whoever wrote most
// recently in the channel; then the alphabet. Accents and case are ignored.

import type { Member } from '@partycast/protocol';

/** Suggestions shown at once, at most. */
export const MAX_SUGGESTIONS = 8;

/** The `@` being typed before the caret: where it starts, and the query after it. */
export interface MentionQuery {
  /** Index of the `@`. */
  readonly start: number;
  readonly query: string;
}

/**
 * The mention being typed at `caret`: an `@` at the start or after whitespace, followed
 * by up to 32 characters that neither start nor end with whitespace and hold no line
 * break or `@`. Nicknames may hold spaces; a space typed after a name ends the mention.
 */
export function mentionQuery(text: string, caret: number): MentionQuery | undefined {
  const match = /(?:^|\s)@((?![\s@])[^\n@]{0,32})?$/.exec(text.slice(0, caret));
  if (!match || /\s$/.test(match[1] ?? '')) {
    return undefined;
  }
  const query = match[1] ?? '';
  return { start: caret - query.length - 1, query };
}

/** Lower case, without accents, for comparing names as people type them. */
export function fold(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase();
}

/** 0 for a prefix of the name, 1 for a prefix of a word in it, 2 for anywhere; else none. */
function tier(name: string, query: string): number | undefined {
  if (name.startsWith(query)) {
    return 0;
  }
  if (name.split(/\s+/).some((word) => word.startsWith(query))) {
    return 1;
  }
  return name.includes(query) ? 2 : undefined;
}

export interface MatchContext {
  /** The member writing, who is never suggested. */
  readonly me: number | undefined;
  /** Authors of the channel's latest messages, most recent first. */
  readonly recent: readonly number[];
  readonly locale: string;
}

export function matchMembers(
  query: string,
  members: Iterable<Member>,
  context: MatchContext,
): Member[] {
  const wanted = fold(query.trim());
  const recency = (id: number) => {
    const index = context.recent.indexOf(id);
    return index === -1 ? Number.POSITIVE_INFINITY : index;
  };
  const ranked = [...members]
    .filter((member) => member.id !== context.me)
    .map((member) => ({ member, tier: tier(fold(member.nickname), wanted) }))
    .filter((entry): entry is { member: Member; tier: number } => entry.tier !== undefined);
  ranked.sort(
    (a, b) =>
      a.tier - b.tier ||
      recency(a.member.id) - recency(b.member.id) ||
      a.member.nickname.localeCompare(b.member.nickname, context.locale),
  );
  return ranked.slice(0, MAX_SUGGESTIONS).map((entry) => entry.member);
}
