// The secure window's replies are read exactly: anything else is dropped.

import { describe, expect, it } from 'vitest';

import { parsePhraseReply } from './phrase-window';

const words = Array(12).fill('abandon');

describe('parsePhraseReply', () => {
  it('reads every reply the window sends', () => {
    for (const action of ['continue', 'cancel', 'current', 'back', 'retry', 'later'] as const) {
      expect(parsePhraseReply({ action, extra: 1 })).toEqual({ action });
    }
    expect(parsePhraseReply({ action: 'words', words: ['a', 'b'] })).toEqual({
      action: 'words',
      words: ['a', 'b'],
    });
    const recover = { action: 'recover', words, address: 'amigos.example.com', signOut: true };
    expect(parsePhraseReply(recover)).toEqual(recover);
  });

  it('drops what is not a reply, or carries too much', () => {
    const long = 'x'.repeat(33);
    for (const value of [
      null,
      'continue',
      { action: 'copy' },
      { action: 'words', words: 'abandon' },
      { action: 'words', words: [long] },
      { action: 'words', words: Array(13).fill('a') },
      { action: 'words', words: [1] },
      { action: 'recover', words: words.slice(1), address: 'a', signOut: true },
      { action: 'recover', words, address: 'x'.repeat(2049), signOut: true },
      { action: 'recover', words, address: 'a', signOut: 'yes' },
    ]) {
      expect(parsePhraseReply(value)).toBeUndefined();
    }
  });
});
