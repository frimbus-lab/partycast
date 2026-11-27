// The settings store of the main process: loads `settings.json`, applies changes one at
// a time, in order, each validated and written before it takes effect, and tells every
// subscriber (each window) the settings after each change.

import { DEFAULT_SETTINGS, type Settings, type SettingsUpdate } from '../../shared/settings';
import { readDocument, serializeDocument, upgrade } from './document';
import { changeSchema } from './schema';

/** Where the settings are kept; the production adapter is a private file (setup.ts). */
export interface SettingsStorage {
  read(): Promise<string | undefined>;
  write(text: string): Promise<void>;
  /** Keeps a copy of the file as it is now, before it is replaced. */
  backUp(): Promise<void>;
}

type Listener = (settings: Settings) => void;

export class SettingsStore {
  private queue: Promise<unknown> = Promise.resolve();
  private readonly listeners = new Set<Listener>();

  private constructor(
    private settings: Settings,
    private readonly storage: SettingsStorage,
    /** No settings were ever stored, so preferences from local storage may be imported. */
    private fresh: boolean,
    /** False while the file is from a newer version: changes then last this session only. */
    private readonly persist: boolean,
  ) {}

  /** Never fails: a file it cannot read or repair leaves the defaults, with a warning. */
  static async load(storage: SettingsStorage): Promise<SettingsStore> {
    const loaded = await storage.read().then(readDocument, (error: unknown) => {
      console.warn('Could not read the settings; using the defaults', error);
      return { settings: DEFAULT_SETTINGS, state: 'missing' as const };
    });
    const store = new SettingsStore(
      loaded.settings,
      storage,
      loaded.state === 'missing',
      loaded.state !== 'newer',
    );
    if (loaded.state === 'newer') {
      console.warn('Settings file from a newer version; using the defaults, without saving');
    }
    if (loaded.state === 'rewrite' || loaded.state === 'unreadable') {
      console.warn(`Settings file ${loaded.state === 'rewrite' ? 'upgraded' : 'unreadable'}`);
      await store.replaceFile(loaded.settings).catch((error: unknown) => {
        console.warn('Could not rewrite the settings file', error);
      });
    }
    return store;
  }

  readonly get = (): Settings => this.settings;

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /**
   * Applies a change from the renderer once it is stored; rejects with a TypeError if it
   * is not valid. The default picture is the main process's to set (ADR 0011), so the
   * stored one is kept whatever the change says.
   */
  change(change: unknown): Promise<Settings> {
    const parsed = changeSchema.safeParse(change);
    if (!parsed.success) {
      return Promise.reject(new TypeError('Invalid settings change'));
    }
    return this.enqueue(() => {
      const { profile } = parsed.data;
      const kept = profile && { profile: { ...profile, picture: this.settings.profile.picture } };
      return { ...this.settings, ...parsed.data, ...kept };
    });
  }

  /**
   * Applies the change `update` computes from the settings as they are when its turn
   * comes, so it builds on every change before it; for the main process's own changes,
   * which may do their own work, such as writing a file, in that turn. Throws a
   * TypeError, and stores nothing, if the change is not valid.
   */
  changeWith(
    update: (current: Settings) => SettingsUpdate | Promise<SettingsUpdate>,
  ): Promise<Settings> {
    return this.enqueue(async () => {
      const parsed = changeSchema.safeParse(await update(this.settings));
      if (!parsed.success) {
        throw new TypeError('Invalid settings change');
      }
      return { ...this.settings, ...parsed.data };
    });
  }

  /**
   * Imports the preferences the renderer kept in local storage (settings version 0),
   * only while nothing has been stored yet; afterwards, resolves with the settings as
   * they are. Whatever does not fit falls back to the default.
   */
  importLegacy(preferences: unknown): Promise<Settings> {
    const document =
      typeof preferences === 'object' && preferences !== null
        ? (preferences as Readonly<Record<string, unknown>>)
        : {};
    return this.enqueue(() => (this.fresh ? upgrade(document, 0) : this.settings));
  }

  private enqueue(next: () => Settings | Promise<Settings>): Promise<Settings> {
    const run = this.queue.then(async () => {
      const settings = await next();
      // Nothing to store when nothing changed, such as the same value set twice.
      if (serializeDocument(settings) !== serializeDocument(this.settings)) {
        if (this.persist) {
          await this.storage.write(serializeDocument(settings));
        }
        this.fresh = false;
        this.settings = settings;
        this.emit();
      }
      return settings;
    });
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async replaceFile(settings: Settings): Promise<void> {
    await this.storage.backUp();
    await this.storage.write(serializeDocument(settings));
  }

  private emit(): void {
    for (const listener of this.listeners) {
      listener(this.settings);
    }
  }
}
