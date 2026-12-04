// The steps every phrase flow shares, driven through the secure window's port: showing a
// new phrase and asking three of its words back, and reading twelve typed words. Words go
// to the window and come back from it; they are never kept here longer than a step.

import { isPhraseWord, PhraseError } from '@partycast/identity';

import {
  CONFIRM_WORDS,
  type EnterProblem,
  type EnterPurpose,
  PHRASE_WORDS,
  type PhraseReply,
  type PhraseView,
} from '../../shared/phrase-window';
import { PhraseSecret } from './secret';

/** The secure window, as flows see it (`secure-window.ts`; faked in tests). */
export interface PhraseScreens {
  /**
   * Opens the window if it is closed, shows `view` and resolves with the person's reply;
   * closing the window replies `cancel`.
   */
  show(view: PhraseView): Promise<PhraseReply>;
  /** Shows `view` without waiting for a reply, such as "working"; replies are ignored. */
  display(view: PhraseView): void;
  /** Closes the window, which erases everything it showed or was typed into it. */
  close(): void;
  /** Brings the window to the front. */
  focus(): void;
}

/** Uniform random integers below `bound`, from the system's secure source. */
export type RandomInt = (bound: number) => number;

/**
 * Shows the words of `secret`, then asks for three of them, chosen at random, until they
 * are right. Resolves `false` when the person cancels or closes the window.
 */
export async function writeDown(
  screens: PhraseScreens,
  secret: PhraseSecret,
  randomInt: RandomInt,
): Promise<boolean> {
  for (;;) {
    if ((await screens.show({ screen: 'words', words: secret.words() })).action !== 'continue') {
      return false;
    }
    const answer = await askBack(screens, secret, randomInt);
    if (answer !== 'back') {
      return answer;
    }
  }
}

async function askBack(screens: PhraseScreens, secret: PhraseSecret, randomInt: RandomInt) {
  const positions = choose(randomInt);
  let wrong = false;
  for (;;) {
    const reply = await screens.show({ screen: 'confirm', positions, wrong });
    if (reply.action === 'back') {
      return 'back' as const;
    }
    if (reply.action !== 'words') {
      return false;
    }
    if (matches(secret.words(), positions, reply.words)) {
      return true;
    }
    wrong = true;
  }
}

/** Three distinct positions of twelve, in order. */
function choose(randomInt: RandomInt): number[] {
  const positions = new Set<number>();
  while (positions.size < CONFIRM_WORDS) {
    positions.add(randomInt(PHRASE_WORDS));
  }
  return [...positions].sort((a, b) => a - b);
}

/** Whether each typed word names the word at its position, as typing a phrase would. */
function matches(words: readonly string[], positions: readonly number[], typed: readonly string[]) {
  return (
    typed.length === positions.length &&
    positions.every((position, index) => names(typed[index] ?? '', words[position] ?? ''))
  );
}

function names(typed: string, word: string): boolean {
  const lower = typed.trim().replace(/[A-Z]/g, (letter) => letter.toLowerCase());
  return lower === word || (lower.length >= 4 && word.startsWith(lower));
}

/** Typed words as a secret, or what is wrong with them, telling no more than which word. */
export function readWords(words: readonly string[]): PhraseSecret | EnterProblem {
  const unknown = words.flatMap((word, index) => (isPhraseWord(word.trim()) ? [] : [index]));
  if (words.length !== PHRASE_WORDS || unknown.length > 0) {
    const missing = Array.from(
      { length: Math.max(0, PHRASE_WORDS - words.length) },
      (_, i) => words.length + i,
    );
    return { kind: 'unknownWords', words: [...unknown, ...missing] };
  }
  try {
    return PhraseSecret.fromWords(words.map((word) => word.trim()));
  } catch (error) {
    if (error instanceof PhraseError) {
      return error.reason === 'badChecksum'
        ? { kind: 'badChecksum' }
        : { kind: 'unknownWords', words: [] };
    }
    throw error;
  }
}

/**
 * Asks for the twelve words for `purpose` until they decode, or the person stops; `check`
 * may refuse a phrase (`notCurrent`), in which case the secret is erased and asked again.
 */
export async function enterWords(
  screens: PhraseScreens,
  purpose: EnterPurpose,
  check: (secret: PhraseSecret) => EnterProblem | null = () => null,
): Promise<PhraseSecret | undefined> {
  let problem: EnterProblem | null = null;
  for (;;) {
    const reply = await screens.show({ screen: 'enter', purpose, problem });
    if (reply.action !== 'words') {
      return undefined;
    }
    const read = readWords(reply.words);
    problem = read instanceof PhraseSecret ? check(read) : read;
    if (read instanceof PhraseSecret && problem === null) {
      return read;
    }
    if (read instanceof PhraseSecret) {
      read.erase();
    }
  }
}
