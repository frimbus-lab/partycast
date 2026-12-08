import { fc, test } from '@fast-check/vitest';
import type { Member, Message, Role, Session } from '@partycast/protocol';
import { describe, expect, expectTypeOf, it } from 'vitest';

import { arbitrary, build, buildList, type Wire, wire } from './index';
import { baseSeed, resetSeeds } from './seed';
import { validator } from './test-support/validator';

describe('strict factories', () => {
  it('return exactly the generated protocol types', () => {
    expectTypeOf(build('Member')).toEqualTypeOf<Member>();
    expectTypeOf(buildList('Role', 2)).toEqualTypeOf<Role[]>();
    expectTypeOf(arbitrary('Session')).toEqualTypeOf<fc.Arbitrary<Session>>();
    // @ts-expect-error A Session is not a Member.
    const member: Member = build('Session');
    // @ts-expect-error Overrides must have the field's type.
    build('Member', { role: 'streamer' });
    // @ts-expect-error A required field cannot be removed.
    build('Member', { id: undefined });
    expect(member).toBeDefined();
  });

  test.prop([fc.constantFrom<Role>('owner', 'admin'), fc.string()])(
    'apply overrides and generate the rest',
    (role, nickname) => {
      const member = build('Member', { role, nickname });
      expect(member).toMatchObject({ role, nickname });
      expect(validator('strict', 'Member')(member)).toBe(true);
    },
  );

  it('leave out an optional field overridden with undefined', () => {
    const messages = buildList('Message', 50, { authorId: undefined, replyTo: 7 });
    expect(messages.every((message) => !('authorId' in message) && message.replyTo === 7)).toBe(
      true,
    );
  });

  it('build as many values as asked for', () => {
    expect(buildList('Member', 5, { role: 'owner' })).toHaveLength(5);
    expect(buildList('Member', 0)).toEqual([]);
    for (const count of [-1, 1.5]) {
      expect(() => buildList('Member', count)).toThrow(
        new RangeError(`count must be a non-negative integer, not ${count}`),
      );
    }
  });

  it('give the values of a list distinct ids, unless the id is overridden', () => {
    // Drawn one by one, 60 ids from a generator that favours small numbers all but always
    // repeat one.
    for (const name of ['Member', 'Message', 'Attachment'] as const) {
      const ids = buildList(name, 60).map((value) => value.id);
      expect(new Set(ids).size, name).toBe(60);
    }
    expect(buildList('Member', 3, { id: 7 }).map((member) => member.id)).toEqual([7, 7, 7]);
    // A schema without an id: nothing to tell its values apart by.
    expect(buildList('ReadState', 60)).toHaveLength(60);
    expect(buildList('Role', 60)).toHaveLength(60);
  });

  it('refuse overrides for fields the schema does not have', () => {
    const misspelt = { rank: 'owner' } as unknown as Partial<Member>;
    expect(() => build('Member', misspelt)).toThrow(
      new TypeError('Schema Member has no property "rank"'),
    );
    expect(() => arbitrary('Role', { value: 'x' } as never)).toThrow(TypeError);
  });
});

describe('wire factories', () => {
  it('are typed with the widened wire types', () => {
    expectTypeOf(wire.build('Member').role).toEqualTypeOf<Wire<Role>>();
    expectTypeOf(wire.build('Message').authorId).toEqualTypeOf<number | null | undefined>();
    expectTypeOf<Message>().toExtend<Wire<Message>>();
  });

  it('accept wire values as overrides', () => {
    const message = wire.build('Message', { authorId: null, mentions: [] });
    expect(message).toMatchObject({ authorId: null, mentions: [] });
    expect(wire.build('Member', { role: 'streamer' }).role).toBe('streamer');
  });
});

describe('reproducible builds', () => {
  it('draw a different value on every call, and the same ones on replay', () => {
    const drawn = [build('Message'), build('Message'), buildList('Message', 2)];
    expect(drawn[0]).not.toEqual(drawn[1]);
    resetSeeds();
    expect([build('Message'), build('Message'), buildList('Message', 2)]).toEqual(drawn);
  });

  // The tests above drew values: had the sequence not restarted before this test, its
  // first value would not be the one a restart gives.
  it('restart the sequence in every test, from a base FC_SEED can replay', () => {
    const first = build('Message');
    resetSeeds();
    expect(build('Message')).toEqual(first);
    expect(Number.isSafeInteger(baseSeed)).toBe(true);
  });
});
