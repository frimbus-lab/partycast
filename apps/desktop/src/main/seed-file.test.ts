import { fc, test } from '@fast-check/vitest';
import { describe, expect } from 'vitest';

import { parseStoredSeed } from './seed-file';

const FILE = '/profile/device-seed.json';
const storedSeed = fc.record({
  version: fc.constant(1),
  protection: fc.constantFrom('os', 'none'),
  seed: fc.base64String(),
});

describe('parseStoredSeed', () => {
  test.prop([storedSeed])('reads every seed file the app writes', (stored) => {
    expect(parseStoredSeed(`${JSON.stringify(stored)}\n`, FILE)).toEqual(stored);
  });

  test.prop([
    storedSeed,
    fc.oneof(
      fc.record({ version: fc.oneof(fc.constant(2), fc.constant('1'), fc.constant(null)) }),
      fc.record({ protection: fc.string().filter((p) => p !== 'os' && p !== 'none') }),
      fc.record({ seed: fc.oneof(fc.integer(), fc.constant(null), fc.constant(['AAAA'])) }),
    ),
  ])('refuses a file with any field it does not recognize', (stored, change) => {
    const text = JSON.stringify({ ...stored, ...change });
    expect(() => parseStoredSeed(text, FILE)).toThrow(`Unrecognized device seed file: ${FILE}`);
  });

  test.prop([fc.jsonValue().filter((value) => typeof value !== 'object' || value === null)])(
    'refuses JSON that is not an object',
    (value) => {
      expect(() => parseStoredSeed(JSON.stringify(value), FILE)).toThrow(/Unrecognized/);
    },
  );

  test.prop([fc.string().filter((text) => !isJson(text))])(
    'refuses text that is not JSON',
    (text) => {
      expect(() => parseStoredSeed(text, FILE)).toThrow(SyntaxError);
    },
  );
});

function isJson(text: string): boolean {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}
