import { fc, test } from '@fast-check/vitest';
import { arbitrary, build } from '@partycast/testing';
import { describe, expect, it } from 'vitest';

import { applyChange, emptySettings, MUTE_FOREVER } from '../../shared/notifications';
import { badgeCount, decide, type NotifyContext } from './rules';

const ORIGIN = 'https://amigos.example';
const NOW = 1_800_000_000_000;
const ME = 1;

const context = (overrides: Partial<NotifyContext> = {}): NotifyContext => ({
  origin: ORIGIN,
  me: ME,
  viewing: undefined,
  focused: false,
  settings: applyChange(emptySettings, { scope: { origin: ORIGIN }, level: 'all' }),
  now: NOW,
  replayed: false,
  ...overrides,
});

/** A message in channel 1..3, by member 1..3, at any time, mentioning the reader or not. */
const arrival = fc
  .tuple(
    arbitrary('Message'),
    fc.integer({ min: 1, max: 3 }),
    fc.integer({ min: 1, max: 3 }),
    fc.boolean(),
  )
  .map(([message, channelId, authorId, mentionsMe]) => ({
    ...message,
    channelId,
    authorId,
    mentions: [...message.mentions.filter((id) => id !== ME), ...(mentionsMe ? [ME] : [])],
  }));
const situation = fc.record({
  viewing: fc.option(
    fc.record({ origin: fc.constant(ORIGIN), channelId: fc.integer({ min: 1, max: 3 }) }),
    {
      nil: undefined,
    },
  ),
  focused: fc.boolean(),
  replayed: fc.boolean(),
  level: fc.constantFrom('all' as const, 'mentions' as const, 'nothing' as const),
});

describe('when a message notifies', () => {
  test.prop([arrival, situation])(
    'exactly when it is not silent, own, replayed or on screen in a focused window, and the level allows it',
    (message, { viewing, focused, replayed, level }) => {
      const settings = applyChange(emptySettings, { scope: { origin: ORIGIN }, level });
      const decision = decide(message, context({ viewing, focused, replayed, settings }));
      const seen = focused && viewing?.channelId === message.channelId;
      const quiet = message.silent === true || message.authorId === ME || seen || replayed;
      const mention = message.mentions.includes(ME);
      const wanted = level === 'all' || (level === 'mentions' && mention);
      expect(decision).toEqual(!quiet && wanted ? { notify: true, mention } : { notify: false });
    },
  );

  it('notifies another member’s message elsewhere, or here while the window is in the background', () => {
    const message = {
      ...build('Message', { channelId: 2, authorId: 2, mentions: [ME] }),
      silent: false,
      createdAt: NOW / 1000,
    };
    expect(decide(message, context())).toEqual({ notify: true, mention: true });
    const here = { origin: ORIGIN, channelId: 2 };
    expect(decide(message, context({ viewing: here, focused: false }))).toEqual({
      notify: true,
      mention: true,
    });
    expect(decide(message, context({ viewing: here, focused: true })).notify).toBe(false);
    expect(
      decide(
        message,
        context({ viewing: { origin: 'https://other.example', channelId: 2 }, focused: true }),
      ).notify,
    ).toBe(true);
  });

  it('skips replayed news, a member it does not know yet, and what the level or a mute forbids', () => {
    const message = {
      ...build('Message', { channelId: 2, authorId: 2, mentions: [] }),
      silent: false,
      // Hours away from this device's clock: only the server's clock dates messages.
      createdAt: NOW / 1000 - 86_400,
    };
    expect(decide(message, context()).notify).toBe(true);
    expect(decide(message, context({ replayed: true })).notify).toBe(false);
    expect(decide(message, context({ me: undefined })).notify).toBe(false);
    expect(decide(message, context({ settings: emptySettings })).notify).toBe(false);
    const muted = applyChange(context().settings, {
      scope: { origin: ORIGIN, channelId: 2 },
      muteUntil: NOW + 1,
    });
    expect(decide(message, context({ settings: muted })).notify).toBe(false);
  });
});

describe('the badge', () => {
  it('counts unread mentions on every server, except where muted or set to nothing', () => {
    const channels = [1, 2, 3, 4].map((id) => build('Channel', { id, kind: 'text' }));
    const readStates = new Map(
      channels.map((channel) => [channel.id, { channelId: channel.id, mentions: channel.id }]),
    );
    let settings = applyChange(emptySettings, {
      scope: { origin: ORIGIN, channelId: 2 },
      level: 'nothing',
    });
    settings = applyChange(settings, {
      scope: { origin: ORIGIN, channelId: 3 },
      muteUntil: MUTE_FOREVER,
    });
    const servers = [
      { origin: ORIGIN, state: { channels, readStates } },
      { origin: 'https://other.example', state: { channels, readStates } },
    ];
    expect(badgeCount(servers, settings, NOW)).toBe(1 + 4 + 10);
    const voice = { ...build('Channel', { id: 9 }), kind: 'voice' } as never;
    const withVoice = [
      {
        origin: ORIGIN,
        state: { channels: [voice], readStates: new Map([[9, { channelId: 9, mentions: 5 }]]) },
      },
    ];
    expect(badgeCount(withVoice, emptySettings, NOW)).toBe(0);
    expect(
      badgeCount(
        [{ origin: ORIGIN, state: { channels, readStates: new Map() } }],
        emptySettings,
        NOW,
      ),
    ).toBe(0);
  });
});
