// When the app suggests a recovery phrase (ADR 0033, "When it is offered"): never before
// first use; after the person joins a second server, links a device, or is made a
// moderator or above; when the app has run for seven days without one; and once more for
// an owner, who would otherwise need the host's command line. Each suggestion, once
// dismissed, is not made again. `recovery-nudges.json` keeps when the app first ran and
// what was dismissed.

import type { Role } from '@partycast/protocol';

import { isPhraseNudge, PHRASE_NUDGES, type PhraseNudge } from '../../shared/recovery-phrase';
import type { DirectoryStorage } from '../devices/directory';

const VERSION = 1;
const WEEK_S = 7 * 24 * 60 * 60;
const MODERATORS: ReadonlySet<Role> = new Set(['moderator', 'admin', 'owner']);

/** What decides a suggestion. */
export interface NudgeFacts {
  /** This device keeps the phrase's keys, or another device's change waits. */
  readonly hasPhrase: boolean;
  readonly servers: number;
  readonly siblings: number;
  /** The person's roles on the servers this device has asked. */
  readonly roles: readonly Role[];
  /** Unix seconds. */
  readonly now: number;
}

interface NudgeFile {
  /** Unix seconds when the app first kept this file. */
  readonly firstRunAt: number;
  readonly dismissed: readonly PhraseNudge[];
}

/** The suggestion for `facts`, or `null`. */
export function nudgeFor(facts: NudgeFacts, kept: NudgeFile): PhraseNudge | null {
  if (facts.hasPhrase) {
    return null;
  }
  const applies: Readonly<Record<PhraseNudge, boolean>> = {
    secondServer: facts.servers >= 2,
    linkedDevice: facts.siblings >= 1,
    moderator: facts.roles.some((role) => MODERATORS.has(role)),
    week: facts.now - kept.firstRunAt >= WEEK_S && facts.servers >= 1,
    // Once more: an owner who dismissed a suggestion is asked one more time.
    owner: facts.roles.includes('owner') && kept.dismissed.length > 0,
  };
  return PHRASE_NUDGES.find((nudge) => applies[nudge] && !kept.dismissed.includes(nudge)) ?? null;
}

export class PhraseNudges {
  private constructor(
    private kept: NudgeFile,
    private readonly storage: DirectoryStorage,
  ) {}

  static async open(storage: DirectoryStorage, now: number): Promise<PhraseNudges> {
    const kept = parse(await storage.read());
    const nudges = new PhraseNudges(kept ?? { firstRunAt: now, dismissed: [] }, storage);
    if (!kept) {
      await nudges.write();
    }
    return nudges;
  }

  current(facts: NudgeFacts): PhraseNudge | null {
    return nudgeFor(facts, this.kept);
  }

  async dismiss(nudge: PhraseNudge): Promise<void> {
    if (!this.kept.dismissed.includes(nudge)) {
      this.kept = { ...this.kept, dismissed: [...this.kept.dismissed, nudge] };
      await this.write();
    }
  }

  private write(): Promise<void> {
    return this.storage.write(`${JSON.stringify({ version: VERSION, ...this.kept }, null, 2)}\n`);
  }
}

/** The file's contents; anything unreadable starts again, which only shows suggestions again. */
function parse(text: string | undefined): NudgeFile | undefined {
  try {
    const value = text === undefined ? undefined : (JSON.parse(text) as Record<string, unknown>);
    const { version, firstRunAt, dismissed } = value ?? {};
    const valid =
      version === VERSION &&
      Number.isSafeInteger(firstRunAt) &&
      Array.isArray(dismissed) &&
      dismissed.every(isPhraseNudge);
    return valid
      ? { firstRunAt: firstRunAt as number, dismissed: [...new Set(dismissed)] }
      : undefined;
  } catch {
    return undefined;
  }
}
