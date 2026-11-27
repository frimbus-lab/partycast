// Fonts the person added (ADR 0011): local files only, kept by the main process under
// their content hash and served on the app's own scheme. The renderer never loads a font
// from the network.

export type FontFormat = 'woff2' | 'ttf' | 'otf';

export interface CustomFont {
  /** The SHA-256 of the file, in lower-case hex. */
  readonly id: string;
  /** The family name from the file's `name` table. */
  readonly family: string;
  readonly format: FontFormat;
}

/** Why a font was not added. */
export type FontProblem = 'tooLarge' | 'notFont' | 'unreadable' | 'noFamily' | 'tooMany';

export type FontImport =
  | { readonly ok: true; readonly font: CustomFont }
  | { readonly ok: false; readonly problem: FontProblem | 'cancelled' };

/** A font family name: letters, digits, spaces, hyphens and underscores; no quotes or CSS. */
export const FAMILY_PATTERN = /^[\p{L}\p{N}][\p{L}\p{N} _-]{0,62}$/u;

/** Where the renderer loads a custom font from. */
export const FONT_ORIGIN = 'app://fonts';

export function fontUrl(font: CustomFont): string {
  return `${FONT_ORIGIN}/${font.id}.${font.format}`;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** `value` as a stored font entry, if every field is what the library writes. */
export function isCustomFont(value: unknown): value is CustomFont {
  return (
    isRecord(value) &&
    typeof value.id === 'string' &&
    /^[0-9a-f]{64}$/.test(value.id) &&
    typeof value.family === 'string' &&
    FAMILY_PATTERN.test(value.family) &&
    (value.format === 'woff2' || value.format === 'ttf' || value.format === 'otf')
  );
}
