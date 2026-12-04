import { randomBytes, randomUUID } from 'node:crypto';

import { fc, test } from '@fast-check/vitest';
import { siblingPublicKeys } from '@partycast/identity';
import { describe, expect, it, vi } from 'vitest';

import { MemoryFile } from '../test-support/devices';
import { serverKeys } from '../test-support/servers';
import { MAX_NOTICES, SiblingNotices } from './notices';
import { parseNotices, type StoredNotice, serializeNotices } from './notices-file';
import { bounded, MAX_AGE_MS, MAX_OUTBOX_TEXT, MAX_POSTINGS, Outbox } from './outbox';
import { type Posting, parseOutbox, serializeOutbox } from './outbox-file';
import { MAX_SEEN, SEEN_WINDOW_S, SeenIds } from './seen';
import { decodeMessage, MAX_SEALED_TEXT } from './wire';

const [server] = fc.sample(serverKeys, { numRuns: 1, seed: 5 });
const fingerprint = server?.fingerprint ?? '';
const device = siblingPublicKeys(randomBytes(32)).deviceId;
const id = () => randomBytes(16).toString('base64url');

const posting = (fields: Partial<Posting> = {}): Posting => ({
  id: id(),
  to: device,
  origin: 'https://amigos.example.com',
  fingerprint,
  sealed: 'AAAA',
  createdAt: 0,
  attempts: 0,
  full: 0,
  nextAt: 0,
  ...fields,
});

describe('the outbox file', () => {
  it('round-trips, keeping only known fields', () => {
    const entries = [posting(), posting({ attempts: 3 })];
    expect(parseOutbox(serializeOutbox(entries))).toEqual(entries);
    const extra = JSON.stringify({ version: 1, postings: [{ ...entries[0], extra: 1 }] });
    expect(parseOutbox(extra)).toEqual([entries[0]]);
  });

  it.each([
    { id: 'short' },
    { to: 'x' },
    { origin: 'ftp://x' },
    { fingerprint: 'pc1-x' },
    { sealed: 'A'.repeat(MAX_SEALED_TEXT + 1) },
    { sealed: 'not base64!' },
    { attempts: -1 },
  ])('refuses %j', (change) => {
    const text = JSON.stringify({ version: 1, postings: [{ ...posting(), ...change }] });
    expect(() => parseOutbox(text)).toThrow('Unrecognized sibling outbox');
  });

  it('refuses what is not JSON or another version, and opens it set aside', async () => {
    expect(() => parseOutbox('{')).toThrow('not JSON');
    const file = new MemoryFile(JSON.stringify({ version: 2, postings: [] }));
    const clock = { now: () => 0, setTimeout, clearTimeout };
    const outbox = await Outbox.open({ storage: file, clock, post: vi.fn(), onChange: vi.fn() });
    expect(outbox.list()).toEqual([]);
    expect(file.asides).toHaveLength(1);
  });

  it('keeps it bounded: none too old, at most so many, at most so much text', () => {
    const now = MAX_AGE_MS + 10;
    expect(bounded([posting({ createdAt: 5 }), posting({ createdAt: 20 })], now)).toHaveLength(1);
    const many = Array.from({ length: MAX_POSTINGS + 5 }, () => posting({ createdAt: now }));
    expect(bounded(many, now)).toEqual(many.slice(5));
    const big = 'A'.repeat(MAX_SEALED_TEXT - 2);
    const heavy = Array.from({ length: 300 }, () => posting({ createdAt: now, sealed: big }));
    const kept = bounded(heavy, now);
    expect(kept.length * big.length).toBeLessThanOrEqual(MAX_OUTBOX_TEXT);
    expect(kept.at(-1)).toBe(heavy.at(-1));
  });
});

const invitation = (fields: Record<string, unknown> = {}) => ({
  kind: 'invitation',
  ref: randomUUID(),
  from: device,
  origin: 'https://amigos.example.com',
  fingerprint,
  name: 'Os Amigos',
  key: server?.key,
  sealedCode: 'AAAA',
  expiresAt: 100,
  senderKeyId: null,
  status: 'unreachable',
  attempts: 1,
  nextAt: 0,
  ...fields,
});

describe('the notices file', () => {
  it('round-trips both kinds', () => {
    const { ref, from, origin, name } = invitation();
    const left = { kind: 'left', ref, from, origin, fingerprint, name, at: 3 };
    const notices = [invitation(), left] as StoredNotice[];
    expect(parseNotices(serializeNotices(notices))).toEqual(notices);
  });

  it.each([
    { kind: 'other' },
    { ref: 'x' },
    { key: siblingPublicKeys(randomBytes(32)).signKey },
    { status: 'joined' },
    { sealedCode: 'A'.repeat(300) },
    { senderKeyId: 'x' },
    { name: 'x'.repeat(300) },
  ])('refuses %j', (change) => {
    const text = JSON.stringify({ version: 1, notices: [invitation(change)] });
    expect(() => parseNotices(text)).toThrow('Unrecognized sibling notices');
  });

  it('starts empty from a damaged file, set aside', async () => {
    expect(() => parseNotices('[')).toThrow('not JSON');
    const file = new MemoryFile('{"version":9}');
    const notices = await SiblingNotices.open(file, vi.fn());
    expect(notices.list()).toEqual([]);
    expect(file.asides).toHaveLength(1);
  });

  it('keeps at most so many, forgetting old ones and those of a server joined', async () => {
    const notices = await SiblingNotices.open(new MemoryFile(), vi.fn());
    for (let i = 0; i < MAX_NOTICES + 3; i += 1) {
      const origin = `https://s${i}.example.com`;
      await notices.addLeft({ from: device, origin, fingerprint, name: 'n', at: 1_000 }, 1_000);
    }
    expect(notices.list()).toHaveLength(MAX_NOTICES);
    await notices.forgetServer('https://s5.example.com', 1_000);
    expect(notices.list()).toHaveLength(MAX_NOTICES - 1);
    await notices.addLeft(
      {
        from: device,
        origin: 'https://new.example.com',
        fingerprint,
        name: 'n',
        at: 1_000 + SEEN_WINDOW_S,
      },
      1_000 + SEEN_WINDOW_S,
    );
    expect(notices.list()).toHaveLength(1);
  });
});

describe('the ids seen', () => {
  it('remembers ids across a reopen, for the window only, and at most so many', async () => {
    const file = new MemoryFile();
    const seen = await SeenIds.open(file);
    const first = id();
    await seen.add(first, 100);
    expect((await SeenIds.open(file)).has(first)).toBe(true);
    await seen.add(id(), 100 + SEEN_WINDOW_S);
    expect(seen.has(first)).toBe(false);
  });

  it('keeps the newest when over the bound', async () => {
    const ids = Array.from({ length: MAX_SEEN + 2 }, (_, i) => [id(), i] as const);
    const file = new MemoryFile(JSON.stringify({ version: 1, seen: ids }));
    const seen = await SeenIds.open(file);
    expect(seen.has(ids[0]?.[0] ?? '')).toBe(false);
    expect(seen.has(ids.at(-1)?.[0] ?? '')).toBe(true);
  });

  it.each(['{', '{"version":1,"seen":[["short",1]]}', '{"version":1,"seen":[[1]]}'])(
    'starts empty from %s, set aside',
    async (text) => {
      const file = new MemoryFile(text);
      expect((await SeenIds.open(file)).has('x')).toBe(false);
      expect(file.asides).toEqual([text]);
    },
  );
});

describe('a listed inbox message', () => {
  test.prop([fc.anything()])('never throws', (value) => {
    expect(() => decodeMessage(value)).not.toThrow();
  });

  it('keeps the id of a message it cannot read, to delete it', () => {
    expect(decodeMessage({ id: 3, sealed: 'AAAA' })).toEqual([{ id: 3, sealed: 'AAAA' }]);
    expect(decodeMessage({ id: 3, sealed: 'a b' })).toEqual([{ id: 3, sealed: null }]);
    const long = 'A'.repeat(MAX_SEALED_TEXT + 1);
    expect(decodeMessage({ id: 3, sealed: long })).toEqual([{ id: 3, sealed: null }]);
    expect(decodeMessage({ id: -3, sealed: 'AAAA' })).toEqual([]);
  });
});
