// `settings.json`: `{ "version": n, ...settings }`. A file from an older version is
// migrated forward, one version at a time; settings that do not fit the schema fall
// back to their defaults. A file that is not JSON, not an object, or from a newer
// version cannot be trusted at all, so the defaults are used instead; the store keeps a
// copy of the original before replacing it. A file from a newer version is left as it
// is: after a downgrade, this version runs on the defaults and writes nothing, so the
// newer version finds its settings again. Each default profile field lost on the way,
// with the rest of the file or alone, waits to be confirmed (ADR 0016).

import { DEFAULT_DEVICES } from '../../shared/devices';
import {
  DEFAULT_APPEARANCE,
  DEFAULT_SETTINGS,
  DEFAULT_UPDATES,
  DEFAULT_VOICE,
  DEFAULT_WINDOW,
  OWN_FIELDS,
  PROFILE_FIELDS,
  type ProfileField,
  SETTINGS_VERSION,
  type Settings,
} from '../../shared/settings';
import { damagedFields, storedSchema, v5ServerProfile } from './schema';

type Document = Readonly<Record<string, unknown>>;

/** Turns a document of version `i` into one of version `i + 1`. */
type Migration = (document: Document) => Document;

/**
 * Version 0 is the preferences the renderer kept in local storage before settings
 * moved to the main process (`{ locale, theme }`); the store imports them through this
 * migration once.
 */
export const MIGRATIONS: readonly Migration[] = [
  ({ locale, theme }) => ({ locale, theme, profile: DEFAULT_SETTINGS.profile }),
  // Version 2: the dark or light theme became one of many themes, with tweaks. Each is
  // named, not taken from today's defaults, which are for new installs only.
  ({ theme, ...rest }) => ({
    ...rest,
    appearance: { ...DEFAULT_APPEARANCE, ...(VERSION_1_THEMES.get(theme) ?? {}) },
  }),
  // Version 3: the microphone, speakers and camera, each "System default".
  (document) => ({ ...document, devices: DEFAULT_DEVICES }),
  // Version 4: voice activity or push-to-talk, and per-user volumes.
  (document) => ({ ...document, voice: DEFAULT_VOICE }),
  // Version 5: automatic updates and keeping running in the tray, both on (ADR 0014).
  (document) => ({ ...document, updates: DEFAULT_UPDATES, window: DEFAULT_WINDOW }),
  // Version 6: each profile field follows the default unless set for a server, and
  // each default field lost waits to be confirmed on its own (ADR 0016).
  ({ profile, ...rest }) => ({ ...rest, profile: profileByField(profile) }),
  // Version 7: the share picker's stream quality, Balanced (8 Mbps) until one is chosen.
  ({ voice, ...rest }) => ({ ...rest, voice: withVoice(voice, ['shareQuality']) }),
  // Version 8: sounds for voice, on at half volume.
  ({ voice, ...rest }) => ({ ...rest, voice: withVoice(voice, ['sounds', 'soundVolume']) }),
  // Version 9: push-to-talk's release delay, 200 ms; push to mute needs no field.
  ({ voice, ...rest }) => ({ ...rest, voice: withVoice(voice, ['releaseDelay']) }),
  // Version 10: background blur for the camera, off (ADR 0037).
  ({ voice, ...rest }) => ({ ...rest, voice: withVoice(voice, ['cameraBlur']) }),
];

/** The theme of version 1's dark or light setting, from version 2 on. */
const VERSION_1_THEMES = new Map<unknown, { theme: string }>([
  ['dark', { theme: 'partycast-dark' }],
  ['light', { theme: 'partycast-light' }],
]);

/** Voice settings with the defaults of `fields`; ones that are not an object stay. */
function withVoice(voice: unknown, fields: readonly (keyof typeof DEFAULT_VOICE)[]): unknown {
  if (typeof voice !== 'object' || voice === null || Array.isArray(voice)) {
    return voice;
  }
  return { ...voice, ...Object.fromEntries(fields.map((field) => [field, DEFAULT_VOICE[field]])) };
}

/**
 * A version 5 profile as version 6 keeps it. A record that already lists its fields, or
 * a mark that already lists them, passes as it is, so migrating twice changes nothing.
 */
function profileByField(profile: unknown): unknown {
  if (typeof profile !== 'object' || profile === null) {
    return profile;
  }
  const { servers, unconfirmed } = profile as Readonly<Record<string, unknown>>;
  // Servers that are not an object stay as they are, to be found lost (schema.ts).
  const records =
    typeof servers === 'object' && servers !== null && !Array.isArray(servers)
      ? { servers: Object.fromEntries(Object.entries(servers).map(([k, v]) => [k, fieldsOf(v)])) }
      : {};
  return { ...profile, ...records, unconfirmed: markOf(unconfirmed) };
}

/**
 * A version 5 server record as the fields of version 6: one that followed the default
 * follows it in every field, with what it was sent; one that kept its own profile, or
 * does not fit, keeps every field.
 */
function fieldsOf(record: unknown): unknown {
  if (Array.isArray((record as { custom?: unknown } | null)?.custom)) {
    return record;
  }
  const parsed = v5ServerProfile.safeParse(record);
  if (!parsed.success || !parsed.data.follows) {
    return OWN_FIELDS;
  }
  return { custom: [], sent: parsed.data.sent ?? {} };
}

/** A mark that said the whole profile waited to be set again covers every field. */
function markOf(mark: unknown): unknown {
  if (mark === undefined || mark === false) {
    return [];
  }
  return mark === true ? [...PROFILE_FIELDS] : mark;
}

// Every version up to this one has a migration.
if (MIGRATIONS.length !== SETTINGS_VERSION) {
  throw new Error('Each settings version needs a migration');
}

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
  const migrated = migrate(fields, version as number);
  const damaged = damagedFields(migrated.profile, version as number);
  const settings = withUnconfirmed(storedSchema.parse(migrated), damaged);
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

/** A document of version `from` brought to this version, not yet checked. */
function migrate(document: Document, from: number): Document {
  return MIGRATIONS.slice(from).reduce((next, step) => step(next), document);
}

/** Settings from a document of version `from`, migrated and checked. */
export function upgrade(document: Document, from: number): Settings {
  return storedSchema.parse(migrate(document, from));
}

function isKnownVersion(version: number): boolean {
  return version >= 1 && version <= SETTINGS_VERSION;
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
