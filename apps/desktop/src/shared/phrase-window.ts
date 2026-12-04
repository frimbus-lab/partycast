// The secure window's contract (ADR 0033, `main/phrase/secure-window.ts`): the one window
// that shows the twelve words and takes them typed. The main process drives it one view at
// a time; the window answers each with a reply. Kept apart from the app's contract, so its
// sandboxed preload bundles nothing the app's preload has, and the main window cannot
// reach it.

import type { Locale } from './locale';
import type { CommitOutcome, RecoverOutcome } from './recovery-phrase';
import type { AppearanceSettings } from './settings';
import type { Theme } from './themes/theme';

/** What the typed words or the address were wrong about. */
export type EnterProblem =
  /** These words, counted from 0, name no word of the list. Nothing else is said. */
  | { readonly kind: 'unknownWords'; readonly words: readonly number[] }
  /** Every word is a word, but one of them is wrong: the checksum fails. */
  | { readonly kind: 'badChecksum' }
  /** Replacing: the words are a phrase, but not the one this device keeps. */
  | { readonly kind: 'notCurrent' }
  /** Recovering: the address is not one PartyCast can reach this way. */
  | { readonly kind: 'address' }
  /** Recovering: the person declined the server's identity, or it did not answer. */
  | { readonly kind: 'server'; readonly reason: 'declined' | 'unreachable' | 'pinConflict' };

/** What the person types the words for. */
export type EnterPurpose = 'recover' | 'check' | 'current';

/** One server's outcome, by community name. */
export interface Outcome<T> {
  readonly name: string;
  readonly outcome: T;
}

export type PhraseView =
  /** What a phrase is, before any word exists. `replacing` offers "I have my current phrase". */
  | { readonly screen: 'intro'; readonly replacing: boolean }
  | { readonly screen: 'words'; readonly words: readonly string[] }
  /** Asks for the words at `positions` (from 0), chosen at random. */
  | { readonly screen: 'confirm'; readonly positions: readonly number[]; readonly wrong: boolean }
  | {
      readonly screen: 'enter';
      readonly purpose: EnterPurpose;
      readonly problem: EnterProblem | null;
    }
  | { readonly screen: 'working' }
  | {
      readonly screen: 'recovered';
      readonly servers: readonly Outcome<RecoverOutcome>[];
      /** Some servers did not answer; "Try again" asks them again. */
      readonly retry: boolean;
    }
  /** After a recovery: why a new phrase now. */
  | { readonly screen: 'offerNew' }
  | { readonly screen: 'checked'; readonly result: 'matches' | 'doesNotMatch' | 'noRecoveryKey' }
  | {
      readonly screen: 'done';
      readonly servers: readonly Outcome<CommitOutcome>[];
      /** Whether this phrase replaced the old one at once, because the person had it. */
      readonly replaced: boolean;
    }
  /** The person declined the native confirmation: nothing was registered. */
  | { readonly screen: 'abandoned' };

export type PhraseReply =
  | { readonly action: 'continue' }
  | { readonly action: 'cancel' }
  /** "I have my current phrase", on the intro of a replacement. */
  | { readonly action: 'current' }
  /** Back from the check to the words. */
  | { readonly action: 'back' }
  | { readonly action: 'retry' }
  /** "Not now", when a new phrase is offered after recovering. */
  | { readonly action: 'later' }
  | { readonly action: 'words'; readonly words: readonly string[] }
  | {
      readonly action: 'recover';
      readonly words: readonly string[];
      readonly address: string;
      readonly signOut: boolean;
    };

/** The look and language the window draws in. */
export interface PhraseWindowLook {
  readonly locale: Locale;
  readonly theme: Theme;
  readonly appearance: AppearanceSettings;
}

/** `window.phrase`, the secure window's bridge (preload/phrase.ts). */
export interface PhraseWindowApi {
  look(): Promise<PhraseWindowLook>;
  /** Calls `listener` with each view, the current one first. */
  onView(listener: (view: PhraseView) => void): () => void;
  reply(reply: PhraseReply): Promise<void>;
}

export const PhraseWindowChannel = {
  look: 'phrase-window:look',
  /** The page is ready for the current view. */
  ready: 'phrase-window:ready',
  reply: 'phrase-window:reply',
  /** Main to the secure window: carries a `PhraseView`. */
  view: 'phrase-window:view',
} as const;

/** The longest word field and address the main process reads. */
export const MAX_WORD_LENGTH = 32;
export const MAX_ADDRESS_LENGTH = 2048;
export const PHRASE_WORDS = 12;
export const CONFIRM_WORDS = 3;

/** `value` as a reply, or `undefined` when it is not one exactly. */
export function parsePhraseReply(value: unknown): PhraseReply | undefined {
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }
  const reply = value as Record<string, unknown>;
  switch (reply.action) {
    case 'continue':
    case 'cancel':
    case 'current':
    case 'back':
    case 'retry':
    case 'later':
      return { action: reply.action };
    case 'words':
      return isWords(reply.words) ? { action: 'words', words: [...reply.words] } : undefined;
    case 'recover':
      return parseRecover(reply);
    default:
      return undefined;
  }
}

function parseRecover(reply: Record<string, unknown>): PhraseReply | undefined {
  const { words, address, signOut } = reply;
  const valid =
    isWords(words) &&
    words.length === PHRASE_WORDS &&
    typeof address === 'string' &&
    address.length <= MAX_ADDRESS_LENGTH &&
    typeof signOut === 'boolean';
  return valid ? { action: 'recover', words: [...words], address, signOut } : undefined;
}

function isWords(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.length <= PHRASE_WORDS &&
    value.every((word) => typeof word === 'string' && word.length <= MAX_WORD_LENGTH)
  );
}
