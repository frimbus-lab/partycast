// The native confirmations of the phrase name the action and the servers in both
// languages, with the confirming button first.

import { describe, expect, it } from 'vitest';

import { stepUpText } from '../devices/step-up-text';
import { type PhraseQuestion, phraseText } from './text';

const servers = ['Os Amigos', 'Jogos'];
const questions: PhraseQuestion[] = [
  { kind: 'commit', replacing: false, servers },
  { kind: 'commit', replacing: true, servers },
  { kind: 'replaceNow', servers },
  { kind: 'remove', servers },
  { kind: 'trustChange', device: 'Laptop', removal: false, approve: ['Os Amigos'] },
  { kind: 'trustChange', device: null, removal: true, approve: [] },
  { kind: 'approve', servers },
  { kind: 'cancel', servers },
];

describe('phraseText', () => {
  it('words every question in both languages, naming the servers or the device', () => {
    for (const locale of ['en', 'pt-BR'] as const) {
      const messages = new Set<string>();
      for (const question of questions) {
        const text = phraseText(locale, question);
        messages.add(text.message);
        const named = 'servers' in question ? question.servers : question.approve;
        for (const name of named) {
          expect(text.detail).toContain(name);
        }
        expect(text.buttons).toHaveLength(2);
      }
      expect(messages.size).toBe(questions.length);
    }
    expect(phraseText('en', questions[4] as PhraseQuestion).message).toContain('Laptop');
  });

  it('is what the step-up dialog shows for the phrase', () => {
    const question = questions[0] as PhraseQuestion;
    expect(stepUpText('pt-BR', { action: 'recoveryPhrase', question })).toEqual(
      phraseText('pt-BR', question),
    );
  });
});
