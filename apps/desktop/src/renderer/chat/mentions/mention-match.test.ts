import { fc, test } from '@fast-check/vitest';
import type { Member } from '@partycast/protocol';
import { arbitrary, build } from '@partycast/testing';
import { describe, expect, it } from 'vitest';

import { fold, MAX_SUGGESTIONS, matchMembers, mentionQuery } from './mention-match';

const member = (id: number, nickname: string): Member => build('Member', { id, nickname });
const names = (members: readonly Member[]) => members.map((m) => m.nickname);
const context = { me: 1, recent: [], locale: 'en' };

describe('the mention being typed', () => {
  it('starts at an @ at the start or after whitespace, up to the caret', () => {
    expect(mentionQuery('@', 1)).toEqual({ start: 0, query: '' });
    expect(mentionQuery('hi @br', 6)).toEqual({ start: 3, query: 'br' });
    expect(mentionQuery('hi @Seed 1', 10)).toEqual({ start: 3, query: 'Seed 1' });
    expect(mentionQuery('hi @br and more', 6)).toEqual({ start: 3, query: 'br' });
    expect(mentionQuery('line\n@a', 7)).toEqual({ start: 5, query: 'a' });
  });

  it('is not a mention inside a word, after a space, across lines or past 32 characters', () => {
    expect(mentionQuery('mail@host', 9)).toBeUndefined();
    expect(mentionQuery('@ x', 3)).toBeUndefined();
    expect(mentionQuery('@a\nb', 4)).toBeUndefined();
    expect(mentionQuery(`@${'a'.repeat(33)}`, 34)).toBeUndefined();
    expect(mentionQuery('no at', 5)).toBeUndefined();
    expect(mentionQuery('@Ana ', 5)).toBeUndefined();
  });
});

describe('mention suggestions', () => {
  const members = [
    member(1, 'Ana'),
    member(2, 'Bruno'),
    member(3, 'Abruna'),
    member(4, 'Zé Bruxo'),
    member(5, 'bruna'),
    member(6, 'Élis'),
  ];

  it('rank a name’s start over a word’s start over anywhere, then the alphabet', () => {
    expect(names(matchMembers('bru', members, context))).toEqual([
      'bruna',
      'Bruno',
      'Zé Bruxo',
      'Abruna',
    ]);
  });

  it('put recent authors first within a rank, and never suggest the writer', () => {
    const recent = { ...context, recent: [2, 9] };
    expect(names(matchMembers('bru', members, recent))).toEqual([
      'Bruno',
      'bruna',
      'Zé Bruxo',
      'Abruna',
    ]);
    expect(names(matchMembers('ana', members, context))).toEqual([]);
    expect(names(matchMembers('ana', members, { ...context, me: undefined }))).toEqual(['Ana']);
  });

  it('ignore accents and case', () => {
    expect(names(matchMembers('ELI', members, context))).toEqual(['Élis']);
    expect(names(matchMembers('ze', members, context))).toEqual(['Zé Bruxo']);
    expect(fold('Ação')).toBe('acao');
  });

  test.prop([fc.array(arbitrary('Member'), { maxLength: 20 }), fc.string({ maxLength: 4 })])(
    'offer at most a few members who match, never the writer',
    (everyone, query) => {
      const me = everyone[0]?.id;
      const found = matchMembers(query, everyone, { ...context, me });
      expect(found.length).toBeLessThanOrEqual(MAX_SUGGESTIONS);
      for (const candidate of found) {
        expect(candidate.id).not.toBe(me);
        expect(fold(candidate.nickname)).toContain(fold(query.trim()));
      }
    },
  );
});
