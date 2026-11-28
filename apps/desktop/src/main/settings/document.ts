// `settings.json`: `{ "version": n, ...settings }`. A file from an older version is
// migrated forward, one version at a time; settings that do not fit the schema fall
// back to their defaults. A file that is not JSON, not an object, or from a newer
// version cannot be trusted at all, so the defaults are used instead; the store keeps a
// copy of the original before replacing it. A file from a newer version is left as it
// is: after a downgrade, this version runs on the defaults and writes nothing, so the
// newer version finds its settings again.

import { DEFAULT_DEVICES } from '../../shared/devices';
import {
  DEFAULT_APPEARANCE,
  DEFAULT_SETTINGS,
  DEFAULT_UPDATES,
  DEFAULT_VOICE,
  DEFAULT_WINDOW,
  SETTINGS_VERSION,
  type Settings,
} from '../../shared/settings';
import { storedSchema } from './schema';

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
  // Version 2: the dark or light theme became one of many themes, with tweaks.
  ({ theme, ...rest }) => ({
    ...rest,
    appearance: {
      ...DEFAULT_APPEARANCE,
      theme: theme === 'light' ? DEFAULT_APPEARANCE.lightTheme : DEFAULT_APPEARANCE.darkTheme,
    },
  }),
  // Version 3: the microphone, speakers and camera, each "System default".
  (document) => ({ ...document, devices: DEFAULT_DEVICES }),
  // Version 4: voice activity or push-to-talk, and per-user volumes.
  (document) => ({ ...document, voice: DEFAULT_VOICE }),
  // Version 5: automatic updates and keeping running in the tray, both on (ADR 0014).
  (document) => ({ ...document, updates: DEFAULT_UPDATES, window: DEFAULT_WINDOW }),
];

// Every version up to this one has a migration.
if (MIGRATIONS.length !== SETTINGS_VERSION) {
  throw new Error('Each settings version needs a migration');
}

export type LoadState =
  /** No file: the defaults, untouched. */
  | 'missing'
  /** The file as this version writes it. */
  | 'current'
  /** Migrated or repaired: the store should keep the original and write this. */
  | 'rewrite'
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

/** The settings in `text`, the contents of `settings.json` if there is one. */
export function readDocument(text: string | undefined): Loaded {
  if (text === undefined) {
    return { settings: DEFAULT_SETTINGS, state: 'missing' };
  }
  const document = parseObject(text);
  const version = document?.version;
  if (document && Number.isSafeInteger(version) && (version as number) > SETTINGS_VERSION) {
    return { settings: DEFAULT_SETTINGS, state: 'newer' };
  }
  if (!document || !Number.isSafeInteger(version) || !isKnownVersion(version as number)) {
    return { settings: DEFAULT_SETTINGS, state: 'unreadable' };
  }
  const { version: _, ...fields } = document;
  const settings = upgrade(fields, version as number);
  const clean = version === SETTINGS_VERSION && text === serializeDocument(settings);
  return { settings, state: clean ? 'current' : 'rewrite' };
}

/** Settings from a document of version `from`, migrated and checked. */
export function upgrade(document: Document, from: number): Settings {
  const current = MIGRATIONS.slice(from).reduce((next, migrate) => migrate(next), document);
  return storedSchema.parse(current);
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
