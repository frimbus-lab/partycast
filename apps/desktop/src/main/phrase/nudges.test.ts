// When the app suggests a phrase (ADR 0033): never before first use, after a second
// server, a linked device, a moderator role or a week, once more for an owner, and never
// again once dismissed or once there is a phrase.

import { describe, expect, it, vi } from 'vitest';

import { MemoryFile } from '../test-support/devices';
import { type NudgeFacts, nudgeFor, PhraseNudges } from './nudges';

const WEEK = 7 * 86_400;
const facts = (change: Partial<NudgeFacts> = {}): NudgeFacts => ({
  hasPhrase: false,
  servers: 1,
  siblings: 0,
  roles: ['member'],
  now: 1000,
  ...change,
});
const fresh = { firstRunAt: 1000, dismissed: [] };

describe('nudgeFor', () => {
  it('suggests nothing on first use with one server', () => {
    expect(nudgeFor(facts(), fresh)).toBeNull();
    expect(nudgeFor(facts({ servers: 0, now: 1000 + WEEK }), fresh)).toBeNull();
  });

  it('suggests after a second server, a linked device, a moderator role or a week', () => {
    expect(nudgeFor(facts({ servers: 2 }), fresh)).toBe('secondServer');
    expect(nudgeFor(facts({ siblings: 1 }), fresh)).toBe('linkedDevice');
    expect(nudgeFor(facts({ roles: ['member', 'moderator'] }), fresh)).toBe('moderator');
    expect(nudgeFor(facts({ now: 1000 + WEEK - 1 }), fresh)).toBeNull();
    expect(nudgeFor(facts({ now: 1000 + WEEK }), fresh)).toBe('week');
  });

  it('never suggests once there is a phrase, or a change waits', () => {
    expect(nudgeFor(facts({ hasPhrase: true, servers: 3, roles: ['owner'] }), fresh)).toBeNull();
  });

  it('asks an owner once more after a dismissal, and nothing after that', () => {
    const owner = facts({ roles: ['owner'] });
    expect(nudgeFor(owner, fresh)).toBe('moderator');
    expect(nudgeFor(owner, { ...fresh, dismissed: ['moderator'] })).toBe('owner');
    expect(nudgeFor(owner, { ...fresh, dismissed: ['moderator', 'owner'] })).toBeNull();
  });
});

describe('PhraseNudges', () => {
  it('remembers the first run and each dismissal, and starts again from a damaged file', async () => {
    const file = new MemoryFile();
    const nudges = await PhraseNudges.open(file, 1000);
    await nudges.dismiss('secondServer');
    await nudges.dismiss('secondServer');
    const again = await PhraseNudges.open(file, 5000);
    expect(again.current(facts({ servers: 2, now: 1000 + WEEK }))).toBe('week');
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    file.text = '{"version":1,"firstRunAt":"soon","dismissed":[]}';
    const reset = await PhraseNudges.open(file, 9000);
    expect(reset.current(facts({ servers: 2 }))).toBe('secondServer');
    expect(file.asides).toEqual([]);
    expect(JSON.parse(file.text)).toEqual({ version: 1, firstRunAt: 9000, dismissed: [] });
  });
});
