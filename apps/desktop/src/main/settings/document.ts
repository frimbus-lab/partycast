// `settings.json`: `{ "version": n, ...settings }`. A file of any version a release
// wrote is read as it is: every version since the oldest only added settings, and a
// setting missing from a file, like one that does not fit, falls back to its default
// (schema.ts). A file that is not JSON, not an object, or from before the oldest version
// cannot be trusted at all, so the defaults are used instead; the store keeps a copy of
// the original before replacing it. A file from a newer version is left as it is: after
// a downgrade, this version runs on the defaults and writes nothing, so the newer version
// finds its settings again. Each default profile field lost on the way, with the rest of
// the file or alone, waits to be confirmed (ADR 0016).

import {
  DEFAULT_SETTINGS,
  PROFILE_FIELDS,
  type ProfileField,
  SETTINGS_VERSION,
  type Settings,
} from '../../shared/settings';
import { damagedFields, storedSchema } from './schema';

type Document = Readonly<Record<string, unknown>>;

/**
 * The oldest version read: the one PartyCast 0.1.0 wrote. A version that changes how a
 * setting is stored, instead of adding one, needs a migration here.
 */
export const OLDEST_VERSION = 6;

export type LoadState =
  /** No file: the defaults, untouched. */
  | 'missing'
  /** The file as this version writes it. */
  | 'current'
  /**
   * From an older version, or written otherwise, such as with a value that did not fit:
   * the store should keep the original and write this.
   */
  | 'migrated'
  /** Not readable at all: the defaults, and the store should keep the original. */
  | 'unreadable'
  /** From a newer version: the defaults, and the store must not touch the file. */
  | 'newer';

export interface Loaded {
  readonly settings: Settings;
  readonly state: LoadState;
}

export function serializeDocument(settings: Settings): string {
  return `${JSON.stringify({ version: SETTINGS_VERSION, ...settings }, null, 2)}\n`;
}

/** The defaults standing in for settings that were lost: no default field is confirmed. */
export const LOST_SETTINGS: Settings = withUnconfirmed(DEFAULT_SETTINGS, PROFILE_FIELDS);

/** The settings in `text`, the contents of `settings.json` if there is one. */
export function readDocument(text: string | undefined): Loaded {
  if (text === undefined) {
    return { settings: DEFAULT_SETTINGS, state: 'missing' };
  }
  const document = parseObject(text);
  const version = document?.version;
  if (document && Number.isSafeInteger(version) && (version as number) > SETTINGS_VERSION) {
    return { settings: LOST_SETTINGS, state: 'newer' };
  }
  if (!document || !Number.isSafeInteger(version) || !isKnownVersion(version as number)) {
    return { settings: LOST_SETTINGS, state: 'unreadable' };
  }
  const { version: _, ...fields } = document;
  const damaged = damagedFields(fields.profile);
  const settings = withUnconfirmed(storedSchema.parse(fields), damaged);
  const clean = version === SETTINGS_VERSION && text === serializeDocument(settings);
  return { settings, state: clean ? 'current' : 'migrated' };
}

/** `settings` with `fields` waiting to be confirmed too. */
function withUnconfirmed(settings: Settings, fields: readonly ProfileField[]): Settings {
  const { profile } = settings;
  const unconfirmed = PROFILE_FIELDS.filter(
    (field) => fields.includes(field) || profile.unconfirmed.includes(field),
  );
  return { ...settings, profile: { ...profile, unconfirmed } };
}

function isKnownVersion(version: number): boolean {
  return version >= OLDEST_VERSION && version <= SETTINGS_VERSION;
}

function parseObject(text: string): Document | undefined {
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as Document)
      : undefined;
  } catch {
    return undefined;
  }
}
