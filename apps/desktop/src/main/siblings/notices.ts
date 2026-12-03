// The sibling notices, kept in a private file (`notices-file.ts`): invitations waiting to
// be redeemed, with their typed state, and servers siblings left. Bounded: at most
// `MAX_NOTICES`, the oldest dropped first; a server-left notice is forgotten after 30
// days, and an invitation 30 days after it expired.

import { randomUUID } from 'node:crypto';

import type { DirectoryStorage } from '../devices/directory';
import { Serial } from '../serial';
import {
  parseNotices,
  type StoredInvitation,
  type StoredLeft,
  type StoredNotice,
  serializeNotices,
  UnrecognizedNoticesError,
} from './notices-file';

export const MAX_NOTICES = 200;
const KEEP_S = 30 * 24 * 60 * 60;

export type NewInvitation = Omit<StoredInvitation, 'kind' | 'ref'>;
export type NewLeft = Omit<StoredLeft, 'kind' | 'ref'>;

export class SiblingNotices {
  private readonly serial = new Serial();

  private constructor(
    private notices: readonly StoredNotice[],
    private readonly storage: DirectoryStorage,
    private readonly onChange: () => void,
  ) {}

  static async open(storage: DirectoryStorage, onChange: () => void): Promise<SiblingNotices> {
    const text = await storage.read();
    let notices: StoredNotice[] = [];
    try {
      notices = text === undefined ? [] : parseNotices(text);
    } catch (error) {
      if (!(error instanceof UnrecognizedNoticesError)) {
        throw error;
      }
      console.warn(`${error.message}; setting them aside`);
      await storage.setAside();
    }
    return new SiblingNotices(notices, storage, onChange);
  }

  list(): readonly StoredNotice[] {
    return this.notices;
  }

  get(ref: string): StoredNotice | undefined {
    return this.notices.find((n) => n.ref === ref);
  }

  /** Keeps an invitation, replacing one from the same sibling for the same server. */
  addInvitation(invitation: NewInvitation, now: number): Promise<void> {
    const notice: StoredInvitation = { kind: 'invitation', ref: randomUUID(), ...invitation };
    return this.change(now, (all) => [...all.filter((n) => !sameServer(n, notice)), notice]);
  }

  /** Keeps that a sibling left a server, replacing an earlier notice of the same. */
  addLeft(left: NewLeft, now: number): Promise<void> {
    const notice: StoredLeft = { kind: 'left', ref: randomUUID(), ...left };
    return this.change(now, (all) => [...all.filter((n) => !sameServer(n, notice)), notice]);
  }

  /** Replaces the invitation `ref` with `change` applied. */
  update(ref: string, change: Partial<NewInvitation>, now: number): Promise<void> {
    return this.change(now, (all) =>
      all.map((n) => (n.ref === ref && n.kind === 'invitation' ? { ...n, ...change } : n)),
    );
  }

  remove(ref: string, now: number): Promise<void> {
    return this.change(now, (all) => all.filter((n) => n.ref !== ref));
  }

  /** Forgets every notice about `origin`, e.g. once this device joined it. */
  forgetServer(origin: string, now: number): Promise<void> {
    return this.change(now, (all) => all.filter((n) => n.origin !== origin));
  }

  private change(
    now: number,
    next: (notices: readonly StoredNotice[]) => readonly StoredNotice[],
  ): Promise<void> {
    return this.serial.run(async () => {
      const notices = bounded(next(this.notices), now);
      await this.storage.write(serializeNotices(notices));
      this.notices = notices;
      this.onChange();
    });
  }
}

function sameServer(a: StoredNotice, b: StoredNotice): boolean {
  return a.kind === b.kind && a.from === b.from && a.origin === b.origin;
}

/** `notices` within the bounds; `now` is Unix seconds. */
function bounded(notices: readonly StoredNotice[], now: number): StoredNotice[] {
  const current = notices.filter((n) =>
    n.kind === 'left' ? now - n.at < KEEP_S : now - n.expiresAt < KEEP_S,
  );
  return current.slice(-MAX_NOTICES);
}
