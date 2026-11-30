// biome-ignore lint/correctness/noNodejsModules: a test reading the shared vectors; it never ships.
import { readFileSync } from 'node:fs';

import { fc, test } from '@fast-check/vitest';
import { describe, expect, it } from 'vitest';

import {
  BLANK,
  checkNickname,
  INVISIBLE,
  JOINERS,
  MAX_NICKNAME_LENGTH,
  WHITE_SPACE,
} from './nickname';

interface NameVectors {
  readonly maxLength: number;
  readonly whiteSpace: [number, number][];
  readonly invisible: [number, number][];
  readonly joiners: [number, number][];
  readonly blank: [number, number][];
  readonly names: { readonly input: string; readonly name: string | null }[];
}

const vectors = JSON.parse(
  readFileSync(`${import.meta.dirname}/../../../../docs/spec/test-vectors/names-v1.json`, 'utf8'),
) as NameVectors;

const ok = (nickname: string) => ({ ok: true, nickname });

/** Characters by code point, so the source stays free of invisible ones. */
const u = (...points: number[]) => String.fromCodePoint(...points);

describe('checkNickname', () => {
  it('follows the name vectors shared with the server', () => {
    expect(vectors.maxLength).toBe(MAX_NICKNAME_LENGTH);
    for (const { input, name } of vectors.names) {
      const check = checkNickname(input);
      expect(check.ok ? check.nickname : null, JSON.stringify(input)).toBe(name);
    }
  });

  it('uses exactly the shared character sets', () => {
    expect(WHITE_SPACE).toEqual(vectors.whiteSpace);
    expect(INVISIBLE).toEqual(vectors.invisible);
    expect(JOINERS).toEqual(vectors.joiners);
    expect(BLANK).toEqual(vectors.blank);
  });

  it('says what is wrong', () => {
    expect(checkNickname(' \t ')).toEqual({ ok: false, problem: 'empty', length: 0 });
    expect(checkNickname('é'.repeat(40))).toEqual({ ok: false, problem: 'tooLong', length: 40 });
    expect(checkNickname(`A${u(0x200b)}na`)).toEqual({
      ok: false,
      problem: 'invisible',
      length: 4,
    });
    expect(checkNickname(`${u(0x200d)}${u(0xfe0f)}`)).toEqual({
      ok: false,
      problem: 'blank',
      length: 2,
    });
  });

  it('refuses a Braille blank, which looks like nothing', () => {
    expect(checkNickname(`Ana${u(0x2800)}`)).toMatchObject({ ok: false, problem: 'invisible' });
  });

  it('trims what Rust trims, not what JavaScript trims', () => {
    // NEL is Unicode White_Space but not JavaScript whitespace; BOM is the reverse.
    expect(checkNickname(`${u(0x85)}Ana${u(0x3000)}`)).toEqual(ok('Ana'));
    expect(checkNickname(`${u(0xfeff)}Ana`)).toMatchObject({ ok: false, problem: 'invisible' });
  });

  it('counts code points, so emoji count once', () => {
    expect(checkNickname('🎮'.repeat(MAX_NICKNAME_LENGTH))).toMatchObject({ ok: true });
  });

  const visible = fc.stringMatching(/^[A-Za-z0-9À-ÿ][A-Za-z0-9À-ÿ ._-]{0,30}$/);

  test.prop([visible, fc.stringMatching(/^[ \t\n]{0,4}$/), fc.stringMatching(/^[ \t\n]{0,4}$/)])(
    'accepts visible names, trimmed, whatever surrounds them',
    (name, before, after) => {
      const check = checkNickname(`${before}${name}${after}`);
      expect(check).toEqual(ok(name.trimEnd()));
    },
  );

  test.prop([fc.string({ unit: 'grapheme', maxLength: 40 })])(
    'returns only names the rules allow',
    (raw) => {
      const check = checkNickname(raw);
      if (check.ok) {
        const length = [...check.nickname].length;
        expect(length).toBeGreaterThan(0);
        expect(length).toBeLessThanOrEqual(MAX_NICKNAME_LENGTH);
        expect(checkNickname(check.nickname)).toEqual(check);
      }
    },
  );

  test.prop([
    visible,
    fc.constantFrom('\u0000', '\u007F', u(0x200b), u(0x202e), u(0x2066), u(0xfeff), '\u{E0041}'),
  ])('refuses any invisible character inside a name', (name, invisible) => {
    expect(checkNickname(`${name}${invisible}x`)).toMatchObject({ ok: false });
  });
});
