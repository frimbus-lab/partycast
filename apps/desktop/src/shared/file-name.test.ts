import { fc, test } from '@fast-check/vitest';
import { describe, expect, it } from 'vitest';

import { FALLBACK_NAME, MAX_NAME, sanitizeFileName } from './file-name';

describe('sanitizeFileName (chat.md §10)', () => {
  it('keeps ordinary names', () => {
    expect(sanitizeFileName('photo.png')).toBe('photo.png');
    expect(sanitizeFileName('relatório final.pdf')).toBe('relatório final.pdf');
  });

  it('leaves only the last segment of a path', () => {
    expect(sanitizeFileName('../../etc/passwd')).toBe('passwd');
    expect(sanitizeFileName('..\\..\\Windows\\win.ini')).toBe('win.ini');
    expect(sanitizeFileName('..')).toBe(FALLBACK_NAME);
    expect(sanitizeFileName('')).toBe(FALLBACK_NAME);
  });

  it('hides nothing and reserves nothing', () => {
    expect(sanitizeFileName('invoice‮gnp.exe')).toBe('invoicegnp.exe');
    expect(sanitizeFileName('a\u0000b\nc')).toBe('abc');
    expect(sanitizeFileName('what?<is>:this*')).toBe('what__is__this_');
    expect(sanitizeFileName('CON')).toBe('_CON');
    expect(sanitizeFileName('nul.txt')).toBe('_nul.txt');
    expect(sanitizeFileName('console.txt')).toBe('console.txt');
    expect(sanitizeFileName(' . trailing. . ')).toBe('trailing');
  });

  test.prop([fc.string({ unit: 'binary' })])('a kept name follows the rule', (name) => {
    const kept = sanitizeFileName(name);
    const length = [...kept].length;
    expect(length).toBeGreaterThanOrEqual(1);
    expect(length).toBeLessThanOrEqual(MAX_NAME);
    expect(kept).not.toMatch(/[/\\<>:"|?*\p{Cc}‮]/u);
    expect(kept).not.toMatch(/^[.\s]|[.\s]$/u);
    expect(sanitizeFileName(kept)).toBe(kept);
  });
});
