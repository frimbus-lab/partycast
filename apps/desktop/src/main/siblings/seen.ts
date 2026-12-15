// The sibling message ids this device has accepted in the last 30 days (identity §16,
// check 5), kept in a private file so a replay is refused after a restart too. Only
// messages that passed checks 1 to 4 are recorded, so only the person's own devices can
// add ids; the list is still bounded, oldest first out. A message sent longer ago than the
// window is refused by its `sentAt` (`receiver.ts`), so forgetting an id never lets an
// old message back in.

import { z } from 'zod';

import { type Document, type DocumentStorage, documentFormat, openDocument } from '../document';
import { decodeBase64url } from '../linking/relay';
import { Serial } from '../serial';

/** How long an id is remembered, in seconds: as long as a server keeps a message. */
export const SEEN_WINDOW_S = 30 * 24 * 60 * 60;
/** At most this many ids are kept. */
export const MAX_SEEN = 20_000;

/** An id and when it was seen, in Unix seconds; the oldest first. */
type Seen = readonly [id: string, at: number];

const messageId = z.string().refine((text) => decodeBase64url(text)?.length === 16);

/** `sibling-seen.json`. */
const seenFile = documentFormat<{ readonly seen: readonly Seen[] }>({
  name: 'sibling messages seen',
  version: 1,
  schema: z.object({ seen: z.array(z.tuple([messageId, z.int()])) }),
  compact: true,
});

export class SeenIds {
  private readonly serial = new Serial();

  private constructor(
    private ids: Map<string, number>,
    private readonly document: Document<{ readonly seen: readonly Seen[] }>,
  ) {}

  /** Loads the ids; a damaged file is set aside and the list starts empty. */
  static async open(storage: DocumentStorage): Promise<SeenIds> {
    const document = await openDocument(storage, seenFile);
    const seen = document.stored?.seen ?? [];
    return new SeenIds(new Map(seen.slice(-MAX_SEEN)), document);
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
      await this.document.write({ seen: [...kept] });
      this.ids = kept;
    });
  }
}
