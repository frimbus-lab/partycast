// `@` suggestions for a message field (WAI-ARIA combobox pattern on a multi-line field):
// while the member types a mention, a listbox of matching members opens; Up and Down move
// the active option, Enter or Tab inserts it, and Escape closes the list. ARIA in HTML
// allows no other role on a <textarea>, so the field keeps its textbox role and carries
// the combobox's aria-autocomplete, aria-controls and aria-activedescendant.

import type { Member } from '@partycast/protocol';
import {
  type KeyboardEvent,
  type RefObject,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import { useI18n } from '../../i18n/context';
import { useChatModel } from '../useChat';
import { matchMembers, mentionQuery } from './mention-match';
import { type MentionRef, shiftMentions } from './mention-text';

export interface MentionValue {
  readonly text: string;
  readonly mentions: readonly MentionRef[];
}

export interface MentionSource {
  readonly value: MentionValue;
  change(value: MentionValue): void;
  readonly field: RefObject<HTMLTextAreaElement | null>;
}

export interface MentionModel {
  readonly suggestions: readonly Member[];
  readonly active: number;
  readonly listId: string;
  optionId(index: number): string;
  choose(member: Member): void;
  /** Handles a key while the list is open; returns whether it did. */
  keyDown(event: KeyboardEvent): boolean;
  /** The new text and caret, after the member typed. */
  edited(text: string, caret: number): void;
  /** The caret, after the member moved it. */
  moved(caret: number): void;
}

export function useMentions(source: MentionSource): MentionModel {
  const list = useSuggestionList(source);
  const { query, caret, suggestions, shown, placeCaret } = list;
  const choose = (member: Member) => {
    if (query) {
      const inserted = insertMention(source.value, { ...query, end: caret }, member);
      source.change(inserted.value);
      placeCaret(inserted.caret, list.setCaret);
    }
  };
  return {
    suggestions,
    active: shown,
    listId: list.listId,
    optionId: (index) => `${list.listId}-${index}`,
    choose,
    keyDown: (event) => listKeyDown(event, list, choose),
    edited: (text, at) => {
      list.setCaret(at);
      list.setActive(0);
      source.change({
        text,
        mentions: shiftMentions(source.value.text, text, source.value.mentions),
      });
    },
    // A selection event that arrives while a mention is being inserted reports the caret
    // from before the insertion.
    moved: (at) => placeCaret.idle() && list.setCaret(at),
  };
}

/** The mention being typed at the caret, the members it suggests, and the active one. */
function useSuggestionList(source: MentionSource) {
  const [caret, setCaret] = useState(source.value.text.length);
  const [active, setActive] = useState(0);
  const [dismissed, setDismissed] = useState<number>();
  const listId = useId();
  const query = mentionQuery(source.value.text, caret);
  const found = useSuggestions(query?.query);
  const suggestions = query && query.start !== dismissed ? found : [];
  const shown = Math.min(active, Math.max(0, suggestions.length - 1));
  const placeCaret = useCaretPlacement(source.field);
  const dismiss = () => setDismissed(query?.start);
  return { caret, setCaret, setActive, dismiss, listId, query, suggestions, shown, placeCaret };
}

/** A key while the list shows; returns whether it did something. */
function listKeyDown(
  event: KeyboardEvent,
  list: ReturnType<typeof useSuggestionList>,
  choose: (member: Member) => void,
): boolean {
  // An input method uses Enter and Tab to finish what it composes.
  if (event.nativeEvent.isComposing) {
    return false;
  }
  const handled = listKey(event.key, list.suggestions.length, {
    setActive: list.setActive,
    setDismissed: list.dismiss,
  });
  const member = list.suggestions[list.shown];
  if (handled === 'choose' && member) {
    choose(member);
  }
  return handled !== undefined;
}

/** `value` with the mention typed between `start` and `end` replaced by `member`. */
export function insertMention(
  value: MentionValue,
  typed: { readonly start: number; readonly end: number },
  member: Member,
): { readonly value: MentionValue; readonly caret: number } {
  const inserted = `@${member.nickname} `;
  const text = value.text.slice(0, typed.start) + inserted + value.text.slice(typed.end);
  const kept = shiftMentions(value.text, text, value.mentions);
  const mention = { id: member.id, name: member.nickname, start: typed.start };
  return { value: { text, mentions: [...kept, mention] }, caret: typed.start + inserted.length };
}

type ListKey = 'move' | 'choose' | 'close' | undefined;

/** What a key does while `count` suggestions show. */
function listKey(
  key: string,
  count: number,
  set: { setActive: (change: (index: number) => number) => void; setDismissed: () => void },
): ListKey {
  if (count === 0) {
    return undefined;
  }
  switch (key) {
    case 'ArrowDown':
      set.setActive((index) => (index + 1) % count);
      return 'move';
    case 'ArrowUp':
      set.setActive((index) => (index - 1 + count) % count);
      return 'move';
    case 'Enter':
    case 'Tab':
      return 'choose';
    case 'Escape':
      set.setDismissed();
      return 'close';
    default:
      return undefined;
  }
}

/** Members matching `query`, best first, from the channel's members and latest authors. */
function useSuggestions(query: string | undefined): Member[] {
  const { locale } = useI18n();
  const { state, rows } = useChatModel();
  return useMemo(() => {
    if (query === undefined) {
      return [];
    }
    const recent = rows
      .flatMap((row) =>
        row.kind === 'message' && row.message.authorId !== undefined ? [row.message.authorId] : [],
      )
      .reverse();
    return matchMembers(query, state.members.values(), { me: state.me?.id, recent, locale });
  }, [query, rows, state.members, state.me, locale]);
}

/** Puts the caret at a position once the text that holds it has rendered. */
function useCaretPlacement(field: RefObject<HTMLTextAreaElement | null>) {
  const pending = useRef<number | undefined>(undefined);
  useLayoutEffect(() => {
    const at = pending.current;
    if (at !== undefined && field.current) {
      pending.current = undefined;
      field.current.setSelectionRange(at, at);
    }
  });
  const place = (at: number, setCaret: (caret: number) => void) => {
    pending.current = at;
    setCaret(at);
  };
  return Object.assign(place, { idle: () => pending.current === undefined });
}
