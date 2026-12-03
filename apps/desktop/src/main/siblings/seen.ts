// The sibling message ids this device has accepted in the last 30 days (identity §16,
// check 5), kept in a private file so a replay is refused after a restart too. Only
// messages that passed checks 1 to 4 are recorded, so only the person's own devices can
// add ids; the list is still bounded, oldest first out. A message sent longer ago than the
// window is refused by its `sentAt` (`receiver.ts`), so forgetting an id never lets an
// old message back in.

import type { DirectoryStorage } from '../devices/directory';
import { isRecord } from '../linking/channel';
import { decodeBase64url } from '../linking/relay';
import { Serial } from '../serial';

/** How long an id is remembered, in seconds: as long as a server keeps a message. */
export const SEEN_WINDOW_S = 30 * 24 * 60 * 60;
/** At most this many ids are kept. */
export const MAX_SEEN = 20_000;

const VERSION = 1;

export class SeenIds {
  private readonly serial = new Serial();

  private constructor(
    private ids: Map<string, number>,
    private readonly storage: DirectoryStorage,
  ) {}

  /** Loads the ids; a damaged file is set aside and the list starts empty. */
  static async open(storage: DirectoryStorage): Promise<SeenIds> {
    const text = await storage.read();
    const ids = text === undefined ? new Map<string, number>() : parse(text);
    if (!ids) {
      console.warn('Unrecognized list of sibling messages seen; setting it aside');
      await storage.setAside();
    }
    return new SeenIds(ids ?? new Map(), storage);
  }

  has(id: string): boolean {
    return this.ids.has(id);
  }

  /** Records `id` as seen at `now` (Unix seconds), forgetting what fell out of the window. */
  add(id: string, now: number): Promise<void> {
    return this.serial.run(async () => {
      const next = new Map([...this.ids].filter(([, at]) => at > now - SEEN_WINDOW_S));
      next.delete(id);
      next.set(id, now);
      const kept = new Map([...next].slice(-MAX_SEEN));
      await this.storage.write(`${JSON.stringify({ version: VERSION, seen: [...kept] })}\n`);
      this.ids = kept;
    });
  }
}

/** The ids in `text`, oldest first; `undefined` if it is not a list this version wrote. */
function parse(text: string): Map<string, number> | undefined {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return undefined;
  }
  const { version, seen } = isRecord(value) ? value : {};
  const valid =
    version === VERSION &&
    Array.isArray(seen) &&
    seen.every(
      (entry: unknown) =>
        Array.isArray(entry) &&
        entry.length === 2 &&
        typeof entry[0] === 'string' &&
        decodeBase64url(entry[0])?.length === 16 &&
        Number.isSafeInteger(entry[1]),
    );
  return valid ? new Map((seen as [string, number][]).slice(-MAX_SEEN)) : undefined;
}
