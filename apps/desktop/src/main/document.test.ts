// What every versioned file in the profile shares: how it is written, what is refused,
// and what happens to a file that is missing, damaged or of another version. The tests of
// each file keep only its own fields and rules.

import { mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { fc, test } from '@fast-check/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import {
  documentFormat,
  openDocument,
  privateStorage,
  UnrecognizedDocumentError,
} from './document';
import { MemoryFile } from './test-support/devices';

interface Tally {
  readonly count: number;
  readonly label?: string;
}

const schema = z.object({
  count: z
    .int()
    .min(0)
    .refine((count) => count !== 13, 'an unlucky count'),
  label: z.string().exactOptional(),
});
const options = { name: 'tally', version: 3, schema };
const tallyFile = documentFormat<Tally>(options);
const tally: fc.Arbitrary<Tally> = fc.record(
  { count: fc.maxSafeNat().filter((count) => count !== 13), label: fc.string() },
  { requiredKeys: ['count'] },
);

describe('a document format', () => {
  it('writes the version first, indented, with a final newline', () => {
    expect(tallyFile.serialize({ count: 2, label: 'a' })).toBe(
      '{\n  "version": 3,\n  "count": 2,\n  "label": "a"\n}\n',
    );
  });

  it('writes a compact document on one line', () => {
    const compact = documentFormat<Tally>({ ...options, compact: true });
    expect(compact.serialize({ count: 2 })).toBe('{"version":3,"count":2}\n');
    expect(compact.parse('{"version":3,"count":2}\n')).toEqual({ count: 2 });
  });

  test.prop([tally])('reads back what it wrote, byte for byte', (contents) => {
    const text = tallyFile.serialize(contents);
    expect(tallyFile.parse(text)).toEqual(contents);
    expect(tallyFile.serialize(tallyFile.parse(text))).toBe(text);
  });

  test.prop([tally])('keeps only the fields its schema names', (contents) => {
    const text = JSON.stringify({ extra: true, version: 3, ...contents, more: [1] });
    expect(tallyFile.parse(text)).toEqual(contents);
  });

  it.each([
    ['text that is not JSON', '{', 'not a JSON object'],
    ['an empty file', '', 'not a JSON object'],
    ['an array', '[]', 'not a JSON object'],
    ['null', 'null', 'not a JSON object'],
    ['a number', '1', 'not a JSON object'],
    ['a newer version', '{"version":4,"count":1}', 'not version 3'],
    ['an older version', '{"version":2,"count":1}', 'not version 3'],
    ['a version that is not a number', '{"version":"3","count":1}', 'not version 3'],
    ['no version', '{"count":1}', 'not version 3'],
    ['a missing field', '{"version":3}', 'count: '],
    ['a field of another type', '{"version":3,"count":"1"}', 'count: '],
    ['a field out of range', '{"version":3,"count":-1}', 'count: '],
    ['a field that breaks a rule', '{"version":3,"count":13}', 'count: an unlucky count'],
    ['an optional field that is null', '{"version":3,"count":1,"label":null}', 'label: '],
  ])('refuses %s, saying why', (_, text, why) => {
    expect(() => tallyFile.parse(text)).toThrow(UnrecognizedDocumentError);
    expect(() => tallyFile.parse(text)).toThrow(`Unrecognized tally file (${why}`);
  });

  it('never repeats a value it refuses', () => {
    const text = '{"version":3,"count":1,"label":{"secret":"hunter2"}}';
    expect(() => tallyFile.parse(text)).toThrow(/^(?!.*hunter2)/);
    expect(new UnrecognizedDocumentError('x').name).toBe('UnrecognizedDocumentError');
  });
});

describe('openDocument', () => {
  it('finds nothing in a missing file, and touches nothing', async () => {
    const storage = new MemoryFile();
    const document = await openDocument(storage, tallyFile);
    expect(document.stored).toBeUndefined();
    expect(storage.writes).toEqual([]);
    expect(storage.asides).toEqual([]);
  });

  test.prop([tally, tally])('finds what was stored, and replaces it', async (first, second) => {
    const storage = new MemoryFile(tallyFile.serialize(first));
    const document = await openDocument(storage, tallyFile);
    expect(document.stored).toEqual(first);
    expect(storage.writes).toEqual([]);
    await document.write(second);
    expect(storage.text).toBe(tallyFile.serialize(second));
    expect((await openDocument(storage, tallyFile)).stored).toEqual(second);
  });

  it.each(['{', '{"version":4,"count":1}', '{"version":3,"count":-1}'])(
    'sets %s aside, warns and finds nothing',
    async (text) => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      const storage = new MemoryFile(text);
      const document = await openDocument(storage, tallyFile);
      expect(document.stored).toBeUndefined();
      expect(storage.asides).toEqual([text]);
      expect(storage.writes).toEqual([]);
      expect(warn).toHaveBeenCalledWith(expect.stringMatching(/^Unrecognized tally file .*aside$/));
    },
  );

  it('leaves a damaged file in place when its format says so, for the next write', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const kept = documentFormat<Tally>({ ...options, replaceDamaged: true });
    const storage = new MemoryFile('{');
    const document = await openDocument(storage, kept);
    expect(document.stored).toBeUndefined();
    expect(storage.text).toBe('{');
    expect(storage.asides).toEqual([]);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('Unrecognized tally file'));
    await document.write({ count: 1 });
    expect(storage.text).toBe(kept.serialize({ count: 1 }));
  });

  it('lets an error reading, setting aside or writing through', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const unreadable = new MemoryFile();
    unreadable.read = () => Promise.reject(new Error('EACCES'));
    await expect(openDocument(unreadable, tallyFile)).rejects.toThrow('EACCES');
    const stuck = new MemoryFile('{');
    stuck.setAside = () => Promise.reject(new Error('EBUSY'));
    await expect(openDocument(stuck, tallyFile)).rejects.toThrow('EBUSY');
    const full = new MemoryFile();
    full.failWrites = true;
    const document = await openDocument(full, tallyFile);
    await expect(document.write({ count: 1 })).rejects.toThrow('disk full');
  });

  it('lets through what a schema throws by itself', async () => {
    const broken = documentFormat<Tally>({
      ...options,
      schema: schema.refine(() => {
        throw new RangeError('a bug');
      }),
    });
    const storage = new MemoryFile(tallyFile.serialize({ count: 1 }));
    await expect(openDocument(storage, broken)).rejects.toThrow(RangeError);
    expect(storage.asides).toEqual([]);
  });
});

describe('privateStorage', () => {
  let profile: string;

  beforeEach(async () => {
    profile = await mkdtemp(join(tmpdir(), 'partycast-document-'));
  });

  afterEach(async () => {
    await rm(profile, { recursive: true, force: true });
  });

  it('reads nothing from a missing file, then what it wrote, owner-only', async () => {
    const file = join(profile, 'nested', 'tally.json');
    const storage = privateStorage(file);
    expect(await storage.read()).toBeUndefined();
    await storage.write('first');
    await storage.write('second');
    expect(await storage.read()).toBe('second');
    expect(await readdir(join(profile, 'nested'))).toEqual(['tally.json']);
    if (process.platform !== 'win32') {
      expect((await stat(file)).mode & 0o777).toBe(0o600);
    }
  });

  it('moves the file aside under a name that says so, keeping its contents', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const storage = privateStorage(join(profile, 'tally.json'));
    await storage.write('{');
    await storage.setAside();
    expect(await storage.read()).toBeUndefined();
    const [aside, ...others] = await readdir(profile);
    expect(others).toEqual([]);
    expect(aside).toMatch(/^tally\.json\.corrupt-\d+$/);
    expect(await readFile(join(profile, aside ?? ''), 'utf8')).toBe('{');
    expect(warn).toHaveBeenCalledWith(expect.stringContaining(aside ?? ''));
  });
});
