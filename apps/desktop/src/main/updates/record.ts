// What the updater remembers between runs, in `updates.json` in the profile: when it last
// checked, for the settings, and which version it last tried to install at launch, so a
// release that fails to install is not retried at every launch (ADR 0014). Not a setting:
// nothing here is the person's choice.

import { z } from 'zod';

export interface UpdateRecord {
  /** When the last check finished, in ms since the epoch. */
  readonly checkedAt: number | null;
  /** The version the last launch downloaded and restarted to install, if any. */
  readonly attempted: string | null;
  /**
   * A version whose last download failed (a checksum mismatch, a dropped connection),
   * so launch does not download it again behind the launch window; the background
   * download or the person's "Update" tries it again.
   */
  readonly failedDownload: string | null;
}

export const EMPTY_RECORD: UpdateRecord = {
  checkedAt: null,
  attempted: null,
  failedDownload: null,
};

export interface UpdateRecordStore {
  get(): UpdateRecord;
  /**
   * Changes the record at once; resolves once it is written, never rejecting: a failed
   * write is logged.
   */
  update(change: Partial<UpdateRecord>): Promise<void>;
}

/** Where the record is kept; the production adapter is a private file. */
export interface RecordFile {
  read(): Promise<string | undefined>;
  write(text: string): Promise<void>;
}

const VERSION = /^\d{1,9}\.\d{1,9}\.\d{1,9}(?:-[0-9A-Za-z.-]{1,64})?$/;

const recordSchema = z.object({
  checkedAt: z.number().int().nonnegative().nullable().catch(null),
  attempted: z.string().regex(VERSION).nullable().catch(null),
  failedDownload: z.string().regex(VERSION).nullable().catch(null),
});

/** The record in `text`; anything missing, damaged or out of shape reads as empty. */
export function parseRecord(text: string | undefined): UpdateRecord {
  if (text === undefined) {
    return EMPTY_RECORD;
  }
  try {
    const parsed = recordSchema.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data : EMPTY_RECORD;
  } catch {
    return EMPTY_RECORD;
  }
}

export async function openRecord(file: RecordFile): Promise<UpdateRecordStore> {
  let record = await file.read().then(parseRecord, (error: unknown) => {
    console.warn('Could not read the update record', error);
    return EMPTY_RECORD;
  });
  let writing: Promise<void> = Promise.resolve();
  return {
    get: () => record,
    update: (change) => {
      record = { ...record, ...change };
      const text = `${JSON.stringify(record)}\n`;
      writing = writing
        .then(() => file.write(text))
        .catch((error: unknown) => console.warn('Could not save the update record', error));
      return writing;
    },
  };
}
