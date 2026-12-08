import { randomBytes, randomUUID } from 'node:crypto';

import { fc, test } from '@fast-check/vitest';
import { siblingPublicKeys } from '@partycast/identity';
import { describe, expect, it, vi } from 'vitest';

import { MemoryFile } from '../test-support/devices';
import { serverKeys } from '../test-support/servers';
import { MAX_NOTICES, SiblingNotices } from './notices';
import { noticesFile, type StoredNotice } from './notices-file';
import { bounded, MAX_AGE_MS, MAX_OUTBOX_TEXT, MAX_POSTINGS } from './outbox';
import { outboxFile, type Posting } from './outbox-file';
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
    const postings = [posting(), posting({ attempts: 3 })];
    const text = outboxFile.serialize({ postings });
    expect(text).toBe(`${JSON.stringify({ version: 1, postings })}\n`);
    expect(outboxFile.parse(text)).toEqual({ postings });
    expect(outboxFile.serialize(outboxFile.parse(text))).toBe(text);
    const extra = JSON.stringify({ version: 1, postings: [{ ...postings[0], extra: 1 }] });
    expect(outboxFile.parse(extra)).toEqual({ postings: [postings[0]] });
  });

  it.each([
    { id: 'short' },
    { id: '!'.repeat(22) },
    { to: 'x' },
    { origin: 'ftp://x' },
    { fingerprint: 'pc1-x' },
    { sealed: 'A'.repeat(MAX_SEALED_TEXT + 1) },
    { sealed: 'not base64!' },
    { sealed: '' },
    { attempts: -1 },
    { full: 1.5 },
    { createdAt: '0' },
  ])('refuses %j', (change) => {
    const text = JSON.stringify({ version: 1, postings: [{ ...posting(), ...change }] });
    expect(() => outboxFile.parse(text)).toThrow('Unrecognized sibling outbox file');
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
    const notices = [invitation(), left, invitation({ sealedCode: null, senderKeyId: 4 })];
    const contents = { notices: notices as StoredNotice[] };
    const text = noticesFile.serialize(contents);
    expect(text).toBe(`${JSON.stringify({ version: 1, notices })}\n`);
    expect(noticesFile.parse(text)).toEqual(contents);
    expect(noticesFile.serialize(noticesFile.parse(text))).toBe(text);
    const extra = JSON.stringify({ version: 1, notices: [{ ...left, extra: 1 }] });
    expect(noticesFile.parse(extra)).toEqual({ notices: [left] });
  });

  it.each([
    { kind: 'other' },
    { ref: 'x' },
    { key: siblingPublicKeys(randomBytes(32)).signKey },
    { status: 'joined' },
    { sealedCode: 'A'.repeat(300) },
    { senderKeyId: 'x' },
    { name: 'x'.repeat(300) },
    { from: 'x' },
    { expiresAt: -1 },
    { kind: 'left' },
    { kind: 'left', at: -1 },
  ])('refuses %j', (change) => {
    const text = JSON.stringify({ version: 1, notices: [invitation(change)] });
    expect(() => noticesFile.parse(text)).toThrow('Unrecognized sibling notices file');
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

  it.each([
    '{"version":1,"seen":[["short",1]]}',
    '{"version":1,"seen":[[1]]}',
    `{"version":1,"seen":[["${id()}",1,2]]}`,
    `{"version":1,"seen":[["${id()}",1.5]]}`,
    '{"version":1,"seen":{}}',
  ])('starts empty from %s, set aside', async (text) => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const file = new MemoryFile(text);
    expect((await SeenIds.open(file)).has('x')).toBe(false);
    expect(file.asides).toEqual([text]);
  });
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
