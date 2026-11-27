// Keeps the servers that follow the default profile up to date with it (ADR 0011,
// profiles.md §4). A server is decided once, the first time it is seen connected
// (custom.ts `firstSight`); nothing is sent to it before. When the default changes, each
// following server gets the change, at once if connected and otherwise once it connects.
// Each server has one lane: one change in flight at a time, the latest default winning,
// and what was sent recorded in the settings, so each change is sent once. Before each
// request the server must still follow the default.

import type { Member } from '@partycast/protocol';

import type { ServerFailure } from '../../shared/servers';
import type { ProfileSettings, SentProfile } from '../../shared/settings';
import { Listeners } from '../app/listeners';
import type { Clock, TimerHandle } from '../connection/ports';
import type { RestResult } from '../connection/rest';
import type { SettingsClient } from '../settings/settings-client';
import type { ServerConnection } from '../store/server-connection';
import type { ServerConnections } from '../store/server-connections';
import { pngBlob, removeMyPicture, updateMe, uploadPicture } from './api';
import { firstSight } from './custom';

export interface SyncPorts {
  readonly connections: Pick<ServerConnections, 'list' | 'subscribe'>;
  readonly settings: Pick<SettingsClient, 'get' | 'subscribe' | 'changeFrom'>;
  readonly clock: Pick<Clock, 'setTimeout' | 'clearTimeout'>;
  /** The default picture's PNG, or `null`. */
  picture(): Promise<Uint8Array | null>;
}

/** What a following server must be sent now, if anything. */
export interface Due {
  readonly nickname?: string;
  /** A new default picture, or `null` to remove the picture. */
  readonly picture?: string | null;
}

/** The changes due, given what was last sent (`null`: nothing yet, so everything). */
export function due(profile: ProfileSettings, sent: SentProfile | null): Due {
  const nickname = profile.nickname !== '' && sent?.nickname !== profile.nickname;
  return {
    ...(nickname ? { nickname: profile.nickname } : {}),
    ...(sent?.picture !== profile.picture || sent === null ? { picture: profile.picture } : {}),
  };
}

const isEmpty = (target: Due) => target.nickname === undefined && target.picture === undefined;

/** Failures the server asks to retry shortly (profiles.md §1). */
const RETRIED = new Set(['busy', 'rate_limited']);
const FIRST_RETRY_MS = 2_000;
const MAX_RETRY_MS = 60_000;

/** What sending came to: the server's answer, or `stopped` when it stopped following. */
type Outcome = RestResult<unknown> | 'stopped';
const SENT: Outcome = { ok: true, value: null };

interface Lane {
  running: boolean;
  /** Something changed while a change was in flight: look again after it. */
  again: boolean;
  /** The change last tried, so a refused one is not sent in a loop. */
  tried: string | undefined;
  retryMs: number;
  timer: TimerHandle | undefined;
}

export class ProfileSync {
  private readonly lanes = new Map<string, Lane>();
  private readonly deciding = new Set<string>();
  private readonly failures = new Map<string, ServerFailure>();
  private readonly listeners = new Listeners();
  private seen = new Set<string>();

  constructor(private readonly ports: SyncPorts) {}

  readonly subscribe = this.listeners.add;

  /** Why the default profile last failed to reach `origin`, until it next does. */
  failure(origin: string): ServerFailure | undefined {
    return this.failures.get(origin);
  }

  /** Checks every server now, and whenever a connection or the settings change. */
  start(): () => void {
    const check = () => this.check();
    const stops = [this.ports.connections.subscribe(check), this.ports.settings.subscribe(check)];
    check();
    return () => {
      for (const stop of stops) {
        stop();
      }
      for (const lane of this.lanes.values()) {
        this.cancelRetry(lane);
      }
    };
  }

  private check(): void {
    const connections = this.ports.connections.list();
    this.forgetGone(connections);
    const { profile } = this.ports.settings.get();
    for (const connection of connections) {
      const { origin } = connection.server;
      const { status, me } = connection.getState();
      const lane = this.lane(origin);
      if (status.state !== 'connected' || !me) {
        lane.tried = undefined;
        continue;
      }
      const entry = profile.servers[origin];
      if (entry === undefined) {
        this.decide(origin, me);
      } else if (entry.follows) {
        this.kick(connection, lane);
      }
    }
  }

  private lane(origin: string): Lane {
    let lane = this.lanes.get(origin);
    if (!lane) {
      lane = {
        running: false,
        again: false,
        tried: undefined,
        retryMs: FIRST_RETRY_MS,
        timer: undefined,
      };
      this.lanes.set(origin, lane);
    }
    return lane;
  }

  /** Records, once, whether a server seen for the first time follows the default. */
  private decide(origin: string, me: Member): void {
    if (this.deciding.has(origin)) {
      return;
    }
    this.deciding.add(origin);
    this.ports.settings
      .changeFrom(({ profile }) =>
        profile.servers[origin]
          ? {}
          : {
              profile: {
                ...profile,
                servers: { ...profile.servers, [origin]: firstSight(profile, me) },
              },
            },
      )
      .catch((error: unknown) => console.error('Could not decide a server’s profile', error))
      .finally(() => this.deciding.delete(origin));
  }

  /** Forgets the servers that are no longer joined, and what was decided for them. */
  private forgetGone(connections: readonly ServerConnection[]): void {
    const origins = new Set(connections.map((connection) => connection.server.origin));
    const gone = [...this.seen].filter((origin) => !origins.has(origin));
    this.seen = origins;
    if (gone.length === 0) {
      return;
    }
    for (const origin of gone) {
      const lane = this.lanes.get(origin);
      if (lane) {
        this.cancelRetry(lane);
      }
      this.lanes.delete(origin);
      this.failures.delete(origin);
    }
    this.listeners.emit();
    this.ports.settings
      .changeFrom(({ profile }) => {
        const servers = Object.fromEntries(
          Object.entries(profile.servers).filter(([origin]) => !gone.includes(origin)),
        );
        return { profile: { ...profile, servers } };
      })
      .catch((error: unknown) => console.error('Could not forget a server’s profile', error));
  }

  /** Runs the server's lane, or asks the running one to look again. */
  private kick(connection: ServerConnection, lane: Lane): void {
    if (lane.running) {
      lane.again = true;
      return;
    }
    lane.running = true;
    this.run(connection, lane)
      .catch((error: unknown) => console.error('Could not send the default profile', error))
      .finally(() => {
        lane.running = false;
      });
  }

  private async run(connection: ServerConnection, lane: Lane): Promise<void> {
    do {
      lane.again = false;
      await this.step(connection, lane);
    } while (lane.again);
  }

  /** Sends what is due now, if the server still follows the default, and records it. */
  private async step(connection: ServerConnection, lane: Lane): Promise<void> {
    const { origin } = connection.server;
    const { profile } = this.ports.settings.get();
    const entry = profile.servers[origin];
    if (!entry?.follows || connection.getState().status.state !== 'connected') {
      return;
    }
    const target = due(profile, entry.sent);
    const key = JSON.stringify([target, entry.sent]);
    if (isEmpty(target) || lane.tried === key) {
      return;
    }
    lane.tried = key;
    const outcome = await this.send(connection, target);
    if (outcome === 'stopped') {
      return;
    }
    if (!outcome.ok) {
      this.failed(origin, lane, outcome);
      return;
    }
    await this.record(origin, entry.sent, sentNow(profile, entry.sent, target));
    this.succeeded(origin, lane);
  }

  private follows(origin: string): boolean {
    return this.ports.settings.get().profile.servers[origin]?.follows === true;
  }

  private async send(connection: ServerConnection, target: Due): Promise<Outcome> {
    const { rest, server } = connection;
    if (target.nickname !== undefined) {
      if (!this.follows(server.origin)) {
        return 'stopped';
      }
      const renamed = await updateMe(rest, { nickname: target.nickname });
      if (!renamed.ok) {
        return renamed;
      }
    }
    return target.picture === undefined ? SENT : this.sendPicture(connection, target.picture);
  }

  private async sendPicture(
    connection: ServerConnection,
    picture: string | null,
  ): Promise<Outcome> {
    const { rest, server } = connection;
    if (picture === null) {
      if (!connection.getState().me?.avatar) {
        return SENT;
      }
      return this.follows(server.origin) ? removeMyPicture(rest) : 'stopped';
    }
    const png = await this.ports.picture().catch(() => null);
    if (!png) {
      return { ok: false, reason: 'unexpected' };
    }
    if (!this.follows(server.origin)) {
      return 'stopped';
    }
    const uploaded = await uploadPicture(rest, pngBlob(png));
    if (!uploaded.ok || !this.follows(server.origin)) {
      return uploaded.ok ? 'stopped' : uploaded;
    }
    return updateMe(rest, { avatar: uploaded.value });
  }

  /** Records `sent`, unless the server stopped following or was reset meanwhile. */
  private record(origin: string, before: SentProfile | null, sent: SentProfile): Promise<unknown> {
    return this.ports.settings
      .changeFrom(({ profile }) => {
        const entry = profile.servers[origin];
        if (!entry?.follows || JSON.stringify(entry.sent) !== JSON.stringify(before)) {
          return {};
        }
        const servers = { ...profile.servers, [origin]: { follows: true as const, sent } };
        return { profile: { ...profile, servers } };
      })
      .catch((error: unknown) => console.error('Could not record the profile sent', error));
  }

  private succeeded(origin: string, lane: Lane): void {
    lane.tried = undefined;
    lane.retryMs = FIRST_RETRY_MS;
    if (this.failures.delete(origin)) {
      this.listeners.emit();
    }
  }

  /** Says why, and tries again later when the server asked to wait. */
  private failed(origin: string, lane: Lane, failure: ServerFailure): void {
    console.warn(`Could not send the default profile to ${origin}: ${failure.reason}`);
    this.failures.set(origin, failure);
    this.listeners.emit();
    if (RETRIED.has(failure.reason) && lane.timer === undefined) {
      const wait = lane.retryMs;
      lane.retryMs = Math.min(wait * 2, MAX_RETRY_MS);
      lane.timer = this.ports.clock.setTimeout(() => {
        lane.timer = undefined;
        lane.tried = undefined;
        this.check();
      }, wait);
    }
  }

  private cancelRetry(lane: Lane): void {
    if (lane.timer !== undefined) {
      this.ports.clock.clearTimeout(lane.timer);
      lane.timer = undefined;
    }
  }
}

/** What the server shows of the default once `target` is sent on top of `sent`. */
function sentNow(profile: ProfileSettings, sent: SentProfile | null, target: Due): SentProfile {
  return {
    nickname: target.nickname ?? sent?.nickname ?? profile.nickname,
    picture: target.picture === undefined ? (sent?.picture ?? null) : target.picture,
  };
}
