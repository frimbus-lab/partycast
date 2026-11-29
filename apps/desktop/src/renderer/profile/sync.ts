// Keeps each server's profile fields that follow the default up to date with it (ADR
// 0016, profiles.md §4). Each field resolves on its own: one set for a server is the
// server's, and is never sent; every other field gets the default, at once if the server
// is connected and otherwise once it connects. A server joined before fields had
// defaults is given a record the first time it is seen (custom.ts `firstSight`), and is
// sent nothing before. Nothing is recorded or sent before the settings load, and the
// default of a field that was lost is sent nowhere until the person confirms it (due.ts).
// Each server has a lane (lanes.ts): one change at a time, the latest default winning,
// and what was sent recorded in the settings field by field, so each change is sent once.

import type { Member } from '@partycast/protocol';

import type { ServerFailure } from '../../shared/servers';
import { isConfirmed, type ProfileField, type SentProfile } from '../../shared/settings';
import { Listeners } from '../app/listeners';
import type { PendingWork } from '../app/pending-work';
import type { Clock } from '../connection/ports';
import type { SettingsClient } from '../settings/settings-client';
import type { ServerConnection } from '../store/server-connection';
import type { ServerConnections } from '../store/server-connections';
import { firstSight, forgetServers, setCustom } from './custom';
import { type Due, due, isEmpty, withSent } from './due';
import { MAX_PICTURE_TRIES, sendChosenPicture } from './join-picture';
import { type Chosen, type Lane, Lanes } from './lanes';
import { sendDefault } from './send-default';

export interface SyncPorts {
  readonly connections: Pick<ServerConnections, 'list' | 'subscribe'>;
  readonly settings: Pick<SettingsClient, 'get' | 'subscribe' | 'changeFrom' | 'isLoaded'>;
  readonly clock: Pick<Clock, 'setTimeout' | 'clearTimeout'>;
  /** Held while a picture chosen when joining waits, so a restart does not lose it. */
  readonly pendingWork: Pick<PendingWork, 'hold'>;
  /** The PNG of the default picture `digest`, or `null` if that is no longer the default. */
  picture(digest: string): Promise<Uint8Array | null>;
}

/** Failures the server asks to retry shortly (profiles.md §1). */
const RETRIED = new Set(['busy', 'rate_limited']);

/**
 * What the person is told about the picture they chose when joining a server, or about a
 * default nickname the server refused because someone there already uses it (ADR 0020).
 */
export type ProfileNotice = 'pictureRefused' | 'pictureNotSent' | 'nicknameTaken';

export class ProfileSync {
  private readonly lanes: Lanes;
  private readonly deciding = new Set<string>();
  private readonly failures = new Map<string, ServerFailure>();
  private readonly notices = new Map<string, ProfileNotice>();
  private readonly listeners = new Listeners();
  private seen = new Set<string>();

  constructor(private readonly ports: SyncPorts) {
    this.lanes = new Lanes(ports.clock, () => this.check());
  }

  readonly subscribe = this.listeners.add;

  /** Why the default profile last failed to reach `origin`, until it next does. */
  failure(origin: string): ServerFailure | undefined {
    return this.failures.get(origin);
  }

  /** What the person should know about the picture chosen when joining `origin`. */
  notice(origin: string): ProfileNotice | undefined {
    return this.notices.get(origin);
  }

  dismiss(origin: string): void {
    if (this.notices.delete(origin)) {
      this.listeners.emit();
    }
  }

  /**
   * Runs `work`, a change to the profile of the server at `origin`, in the server's
   * lane: after the change in flight there, and before any that follows.
   */
  withServer<T>(origin: string, work: () => Promise<T>): Promise<T> {
    return this.lanes.serially(origin, work);
  }

  /**
   * Sends the picture chosen when joining `origin` once the server is connected, in its
   * lane. The picture is the server's own from now on.
   */
  sendJoinPicture(origin: string, png: Uint8Array): Promise<void> {
    const lane = this.lanes.get(origin);
    this.lanes.drop(lane);
    lane.chosen = { png, tries: 0, release: this.ports.pendingWork.hold() };
    return setCustom(this.ports.settings, origin, 'picture', true)
      .catch((error: unknown) => console.error('Could not keep the picture chosen', error))
      .then(() => this.check());
  }

  /**
   * The person changed or removed the picture of `origin` from its profile dialog, or
   * let it follow the default: the picture chosen when joining is no longer sent.
   */
  dropJoinPicture(origin: string): void {
    this.lanes.drop(this.lanes.get(origin));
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
      this.lanes.cancelAll();
    };
  }

  /**
   * Goes through every connected server. Until the settings load, only a picture chosen
   * when joining is sent; no server is recorded or sent the default.
   */
  private check(): void {
    const connections = this.ports.connections.list();
    const loaded = this.ports.settings.isLoaded();
    // Before the settings load, there is no record to forget.
    if (loaded) {
      this.forgetGone(connections);
    }
    const { profile } = this.ports.settings.get();
    for (const connection of connections) {
      const { origin } = connection.server;
      const { status, me } = connection.getState();
      const lane = this.lanes.get(origin);
      if (status.state !== 'connected' || !me) {
        lane.tried = undefined;
      } else if (!loaded) {
        if (lane.chosen) {
          this.kick(connection, lane);
        }
      } else if (profile.servers[origin] === undefined) {
        this.decide(origin, me);
      } else {
        this.kick(connection, lane);
      }
    }
  }

  /** Records, once, which fields of a server seen for the first time are its own. */
  private decide(origin: string, me: Member): void {
    if (this.deciding.has(origin)) {
      return;
    }
    this.deciding.add(origin);
    this.ports.settings
      .changeFrom(({ profile }) => {
        const entry = profile.servers[origin] ?? firstSight(profile, me);
        return { profile: { ...profile, servers: { ...profile.servers, [origin]: entry } } };
      })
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
      this.lanes.forget(origin);
      this.failures.delete(origin);
    }
    this.listeners.emit();
    forgetServers(this.ports.settings, gone).catch((error: unknown) =>
      console.error('Could not forget a server’s profile', error),
    );
  }

  /** Runs the sync in the server's lane, or asks the run there to look again. */
  private kick(connection: ServerConnection, lane: Lane): void {
    if (lane.running) {
      lane.again = true;
      return;
    }
    lane.running = true;
    this.lanes
      .serially(connection.server.origin, () => this.run(connection, lane))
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

  /** Sends what is due now: a picture chosen when joining, then the default. */
  private async step(connection: ServerConnection, lane: Lane): Promise<void> {
    const { origin } = connection.server;
    const known = this.ports.settings.get().profile.servers[origin] !== undefined;
    // A lane waiting to retry waits for its turn, whatever else changes meanwhile.
    if (!known || lane.timer !== undefined || connection.getState().status.state !== 'connected') {
      return;
    }
    if (lane.chosen && !(await this.sendChosen(connection, lane, lane.chosen))) {
      return;
    }
    if (this.ports.settings.isLoaded()) {
      await this.sendDue(connection, lane);
    }
  }

  /** Sends what is due of the default, as the settings are now, and records what was sent. */
  private async sendDue(connection: ServerConnection, lane: Lane): Promise<void> {
    const { origin } = connection.server;
    const { profile } = this.ports.settings.get();
    const entry = profile.servers[origin];
    const target = entry && due(profile, entry);
    if (!entry || !target || isEmpty(target)) {
      this.succeeded(origin, lane);
      return;
    }
    const key = JSON.stringify([target, entry]);
    if (lane.tried === key) {
      return;
    }
    lane.tried = key;
    // Checked again before each request: still following, and still confirmed.
    const follows = (field: ProfileField) =>
      this.follows(origin, field) && isConfirmed(this.ports.settings.get().profile, field);
    const ports = { follows, picture: this.ports.picture };
    const { outcome, done } = await sendDefault(connection, target, ports);
    if (Object.keys(done).length > 0) {
      await this.record(origin, entry.sent, done);
    }
    if (outcome !== 'stopped') {
      outcome.ok ? this.succeeded(origin, lane) : this.failed(origin, lane, outcome);
    }
  }

  /** Whether `field` of the server at `origin` follows the default right now. */
  private follows(origin: string, field: ProfileField): boolean {
    const entry = this.ports.settings.get().profile.servers[origin];
    return entry !== undefined && !entry.custom.includes(field);
  }

  /**
   * Records each field of `target` as sent, unless it was set for the server, reset or
   * sent otherwise meanwhile.
   */
  private record(origin: string, before: SentProfile, target: Due): Promise<unknown> {
    return this.ports.settings
      .changeFrom(({ profile }) => {
        const entry = profile.servers[origin];
        const next = entry && withSent(entry, before, target);
        return next
          ? { profile: { ...profile, servers: { ...profile.servers, [origin]: next } } }
          : {};
      })
      .catch((error: unknown) => console.error('Could not record the profile sent', error));
  }

  private succeeded(origin: string, lane: Lane): void {
    this.lanes.succeeded(lane);
    if (this.failures.delete(origin)) {
      this.listeners.emit();
    }
  }

  /** Says why, and tries again later when the server asked to wait. */
  private failed(origin: string, lane: Lane, failure: ServerFailure): void {
    console.warn(`Could not send the default profile to ${origin}: ${failure.reason}`);
    this.failures.set(origin, failure);
    if (failure.reason === 'nickname_taken') {
      this.notices.set(origin, 'nicknameTaken');
    }
    this.listeners.emit();
    if (RETRIED.has(failure.reason)) {
      this.lanes.retryLater(lane);
    }
  }

  /**
   * Sends the picture chosen when joining; says whether the lane may go on. A refused
   * picture leaves the field to the default; the person is told, as when it was not sent.
   * One the person replaced meanwhile in the profile dialog is left to that choice.
   */
  private async sendChosen(
    connection: ServerConnection,
    lane: Lane,
    chosen: Chosen,
  ): Promise<boolean> {
    const { origin } = connection.server;
    const current = () => lane.chosen === chosen;
    const wanted = () => current() && !this.follows(origin, 'picture');
    const outcome = await sendChosenPicture(connection, chosen.png, wanted);
    if (!current()) {
      return true;
    }
    chosen.tries += 1;
    if (outcome === 'retry' && chosen.tries < MAX_PICTURE_TRIES) {
      this.lanes.retryLater(lane);
      return false;
    }
    this.lanes.drop(lane);
    if (outcome === 'refused') {
      await setCustom(this.ports.settings, origin, 'picture', false).catch((error: unknown) =>
        console.error('Could not let the default picture stand in', error),
      );
    }
    if (outcome === 'refused' || outcome === 'retry') {
      this.notices.set(origin, outcome === 'refused' ? 'pictureRefused' : 'pictureNotSent');
      this.listeners.emit();
    }
    return true;
  }
}
