// Notification settings and requests, shared by the main process, which stores the
// settings and shows notifications, and the renderer, which decides when to ask. Levels
// are device-local: per server and per channel, all messages, mentions only (the default)
// or nothing, plus mute for a while. A channel's own level overrides its server's; a mute
// of either silences the channel. Pure, so both sides apply the same rules.

export type NotifyLevel = 'all' | 'mentions' | 'nothing';

export const NOTIFY_LEVELS: readonly NotifyLevel[] = ['all', 'mentions', 'nothing'];

export const DEFAULT_LEVEL: NotifyLevel = 'mentions';

/** A mute that lasts until the member lifts it. */
export const MUTE_FOREVER = Number.MAX_SAFE_INTEGER;

export interface ScopeSettings {
  /** Absent: a channel follows its server, and a server uses the default. */
  readonly level?: NotifyLevel;
  /** Milliseconds since the epoch; muted before then. */
  readonly muteUntil?: number;
}

export interface ServerNotifications extends ScopeSettings {
  /** By channel id. */
  readonly channels: Readonly<Record<string, ScopeSettings>>;
}

export interface NotificationSettings {
  /** By server origin. */
  readonly servers: Readonly<Record<string, ServerNotifications>>;
}

export const emptySettings: NotificationSettings = { servers: {} };

/** A server, or one of its channels. */
export interface Scope {
  readonly origin: string;
  readonly channelId?: number;
}

/** A change to one scope; `null` clears a setting, so it is inherited again. */
export interface SettingsChange {
  readonly scope: Scope;
  readonly level?: NotifyLevel | null;
  readonly muteUntil?: number | null;
}

/** How a channel notifies now, after inheritance and mutes. */
export interface Effective {
  readonly level: NotifyLevel;
  /** The level comes from the server or the default, not the channel itself. */
  readonly inherited: boolean;
  /** When the mute that applies ends, if one does. */
  readonly mutedUntil: number | undefined;
}

export function resolve(settings: NotificationSettings, scope: Scope, now: number): Effective {
  const server = settings.servers[scope.origin];
  const channel = scope.channelId === undefined ? undefined : server?.channels[scope.channelId];
  const mutes = [server?.muteUntil, channel?.muteUntil].filter(
    (until): until is number => until !== undefined && until > now,
  );
  return {
    level: channel?.level ?? server?.level ?? DEFAULT_LEVEL,
    inherited: channel?.level === undefined,
    mutedUntil: mutes.length > 0 ? Math.max(...mutes) : undefined,
  };
}

/** When the next mute that will end ends, if any does; mutes until lifted never end. */
export function nextMuteEnd(settings: NotificationSettings, now: number): number | undefined {
  const ends = Object.values(settings.servers).flatMap((server) => [
    server.muteUntil,
    ...Object.values(server.channels).map((channel) => channel.muteUntil),
  ]);
  const future = ends.filter(
    (until): until is number => until !== undefined && until > now && until !== MUTE_FOREVER,
  );
  return future.length > 0 ? Math.min(...future) : undefined;
}

/** Whether a message notifies at this level: every one, or one that mentions the member. */
export function allows(effective: Effective, mention: boolean): boolean {
  if (effective.mutedUntil !== undefined) {
    return false;
  }
  return effective.level === 'all' || (effective.level === 'mentions' && mention);
}

/** `settings` with `change` applied; a scope left with nothing set is dropped. */
export function applyChange(
  settings: NotificationSettings,
  change: SettingsChange,
): NotificationSettings {
  const { origin, channelId } = change.scope;
  const server = settings.servers[origin] ?? { channels: {} };
  const changed =
    channelId === undefined
      ? { ...changeScope(server, change), channels: server.channels }
      : { ...server, channels: withEntry(server.channels, String(channelId), change) };
  const empty = changed.level === undefined && changed.muteUntil === undefined;
  const keep = !empty || Object.keys(changed.channels).length > 0;
  const servers = { ...settings.servers };
  if (keep) {
    servers[origin] = changed;
  } else {
    delete servers[origin];
  }
  return { servers };
}

function withEntry(
  channels: Readonly<Record<string, ScopeSettings>>,
  key: string,
  change: SettingsChange,
): Record<string, ScopeSettings> {
  const next = { ...channels };
  const scope = changeScope(channels[key] ?? {}, change);
  if (scope.level === undefined && scope.muteUntil === undefined) {
    delete next[key];
  } else {
    next[key] = scope;
  }
  return next;
}

function changeScope(scope: ScopeSettings, change: SettingsChange): ScopeSettings {
  const level = change.level === undefined ? scope.level : (change.level ?? undefined);
  const muteUntil =
    change.muteUntil === undefined ? scope.muteUntil : (change.muteUntil ?? undefined);
  return {
    ...(level === undefined ? {} : { level }),
    ...(muteUntil === undefined ? {} : { muteUntil }),
  };
}

/** What the renderer asks the main process to show, for one message. */
export interface NotificationRequest {
  readonly origin: string;
  readonly channelId: number;
  readonly messageId: number;
  /**
   * The channel and author names, and the message as plain text. The main process names
   * the server from its own registry, and cleans and shortens these.
   */
  readonly channel: string;
  readonly author: string;
  readonly body: string;
  /** The message mentions the member, which the main process checks the level against. */
  readonly mention: boolean;
}

/** Where a notification leads when clicked. */
export interface NotificationTarget {
  readonly origin: string;
  readonly channelId: number;
  readonly messageId: number;
}

/** Text fields are bounded, so a compromised renderer cannot post a novel. */
export const MAX_NAME_LENGTH = 100;
export const MAX_BODY_LENGTH = 300;
const MAX_ORIGIN_LENGTH = 2048;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isId = (value: unknown): value is number =>
  Number.isSafeInteger(value) && (value as number) > 0;
const isText = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value.length <= max;

export function isNotifyLevel(value: unknown): value is NotifyLevel {
  return value === 'all' || value === 'mentions' || value === 'nothing';
}

/** `value` as a notification target, if it is one. */
export function isNotificationTarget(value: unknown): value is NotificationTarget {
  return (
    isRecord(value) &&
    isText(value.origin, MAX_ORIGIN_LENGTH) &&
    isId(value.channelId) &&
    isId(value.messageId)
  );
}

/** `value` as a notification request, if every field has the right type and size. */
export function isNotificationRequest(value: unknown): value is NotificationRequest {
  return (
    isRecord(value) &&
    isNotificationTarget(value) &&
    isText(value.channel, MAX_NAME_LENGTH) &&
    isText(value.author, MAX_NAME_LENGTH) &&
    isText(value.body, MAX_BODY_LENGTH) &&
    typeof value.mention === 'boolean'
  );
}

/** `value` as one scope's settings, as stored. */
export function isScopeSettings(value: unknown): value is ScopeSettings {
  return (
    isRecord(value) &&
    (value.level === undefined || isNotifyLevel(value.level)) &&
    (value.muteUntil === undefined ||
      (Number.isSafeInteger(value.muteUntil) && (value.muteUntil as number) >= 0))
  );
}

/** `value` as stored settings: every server and channel entry valid. */
export function isNotificationSettings(value: unknown): value is NotificationSettings {
  if (!isRecord(value) || !isRecord(value.servers)) {
    return false;
  }
  return Object.values(value.servers).every(
    (server) =>
      isRecord(server) &&
      isScopeSettings(server) &&
      isRecord(server.channels) &&
      Object.entries(server.channels).every(
        ([key, channel]) => isId(Number(key)) && isScopeSettings(channel),
      ),
  );
}

/** `value` as a settings change, if it names a scope and changes something valid. */
export function isSettingsChange(value: unknown): value is SettingsChange {
  if (!isRecord(value) || !isRecord(value.scope)) {
    return false;
  }
  const { scope, level, muteUntil } = value;
  const scoped =
    isText(scope.origin, MAX_ORIGIN_LENGTH) &&
    (scope.channelId === undefined || isId(scope.channelId));
  const levelOk = level === undefined || level === null || isNotifyLevel(level);
  const muteOk =
    muteUntil === undefined ||
    muteUntil === null ||
    (Number.isSafeInteger(muteUntil) && (muteUntil as number) >= 0);
  return scoped && levelOk && muteOk && (level !== undefined || muteUntil !== undefined);
}
