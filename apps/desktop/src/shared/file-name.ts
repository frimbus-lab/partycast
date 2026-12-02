// File names from servers are untrusted text (ADR 0025, chat.md §10). This is the
// server's own rule (apps/server/src/attachments/names.rs), applied again by the client
// before a name reaches a save dialog or the screen, because a hostile server need not
// have applied it: the last path segment, without control or format characters, with
// `<>:"|?*` replaced, trimmed of dots and spaces, not a Windows device name, at most
// 128 characters, never empty.

export const MAX_NAME = 128;
export const FALLBACK_NAME = 'file';

const DEVICES = new Set([
  'CON',
  'PRN',
  'AUX',
  'NUL',
  ...Array.from({ length: 9 }, (_, index) => `COM${index + 1}`),
  ...Array.from({ length: 9 }, (_, index) => `LPT${index + 1}`),
]);

/** Control characters, and format characters that hide or reorder text. */
const INVISIBLE = /[\p{Cc}­؜᠎​-‏‪-‮⁠-⁤⁦-⁯﻿￹-￻]/gu;

/** Dots and whitespace (Unicode `White_Space`) at either end. */
const ENDS = /^[.\s\u0085]+|[.\s\u0085]+$/gu;

export function sanitizeFileName(name: string): string {
  const last = name.slice(Math.max(name.lastIndexOf('/'), name.lastIndexOf('\\')) + 1);
  const cleaned = last.replace(INVISIBLE, '').replace(/[<>:"|?*]/g, '_');
  let kept = [...cleaned.replace(ENDS, '')].slice(0, MAX_NAME).join('').replace(ENDS, '');
  if (kept === '') {
    return FALLBACK_NAME;
  }
  if (isDevice(kept)) {
    kept = [...`_${kept}`].slice(0, MAX_NAME).join('').replace(ENDS, '');
  }
  return kept;
}

function isDevice(name: string): boolean {
  const dot = name.indexOf('.');
  const stem = (dot === -1 ? name : name.slice(0, dot)).trimEnd();
  return DEVICES.has(stem.toUpperCase());
}
