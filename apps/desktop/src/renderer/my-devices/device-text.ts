// The words of User Settings → Devices (ADR 0031): a device's name and facts, where it
// cannot be signed out because it is the last device there, and what renaming or signing
// out came to on each server, naming what is still pending.

import type {
  DeviceAction,
  DeviceOnServer,
  LinkedDevice,
  ServerOutcome,
} from '../../shared/linked-devices';
import type { ServerFailure } from '../../shared/servers';
import { failureMessage } from '../i18n/failures';
import type { Translate } from '../i18n/types';

const DAY = 86_400;

/** A device's name: its label, else "This device" or "Unnamed device". */
export function deviceName(t: Translate, device: LinkedDevice): string {
  if (device.label !== null) {
    return device.label;
  }
  return t(device.current ? 'myDevices.thisDevice' : 'myDevices.unnamed');
}

export interface FactContext {
  readonly list: readonly LinkedDevice[];
  /** Unix seconds now. */
  readonly now: number;
  formatDate(seconds: number): string;
}

/** When it was linked and by which device, when it was last active, and who lists it. */
export function deviceFacts(t: Translate, device: LinkedDevice, context: FactContext): string[] {
  const facts: string[] = [];
  if (device.linkedAt !== null) {
    facts.push(linkedText(t, device, { ...context, linkedAt: device.linkedAt }));
  }
  if (device.lastActiveAt !== null) {
    const days = Math.floor(context.now / DAY) - Math.floor(device.lastActiveAt / DAY);
    facts.push(activeText(t, days));
  }
  const only = device.servers[0];
  if (!device.known && only) {
    facts.push(t('myDevices.onlyOn', { server: only.name }));
  }
  return facts;
}

function linkedText(
  t: Translate,
  device: LinkedDevice,
  context: FactContext & { readonly linkedAt: number },
): string {
  const date = context.formatDate(context.linkedAt);
  if (!device.known) {
    return t('myDevices.addedOn', { date });
  }
  const by = context.list.find((other) => other.ref === device.linkedBy);
  return by
    ? t('myDevices.linkedBy', { date, device: deviceName(t, by) })
    : t('myDevices.linkedOn', { date });
}

function activeText(t: Translate, days: number): string {
  if (days <= 0) {
    return t('myDevices.activeToday');
  }
  return days === 1
    ? t('myDevices.activeYesterday')
    : t('myDevices.activeDaysAgo', { count: days });
}

const enrolledOn = (device: LinkedDevice, origin: string) =>
  device.servers.some((server) => server.origin === origin && server.standing === 'enrolled');

/** The servers where `device` is the only one signed in: signing it out there is refused. */
export function aloneOn(device: LinkedDevice, list: readonly LinkedDevice[]): DeviceOnServer[] {
  return device.servers.filter(
    (server) =>
      server.standing === 'enrolled' &&
      !list.some((other) => other.ref !== device.ref && enrolledOn(other, server.origin)),
  );
}

/** Whether signing `device` out would reach at least one server. */
export function canSignOut(device: LinkedDevice, list: readonly LinkedDevice[]): boolean {
  const alone = new Set(aloneOn(device, list).map((server) => server.origin));
  return device.servers.some(
    (server) =>
      server.standing === 'unreachable' ||
      (server.standing === 'enrolled' && !alone.has(server.origin)),
  );
}

export type DeviceActionKind = 'rename' | 'revoke' | 'signOut';

/** What an action came to, in a sentence or a few: what is done, pending or refused. */
export function actionText(
  t: Translate,
  action: { readonly kind: DeviceActionKind; readonly device: string },
  result: DeviceAction,
): string {
  if (result.outcome !== 'done') {
    return t(result.outcome === 'declined' ? 'myDevices.declined' : 'myDevices.invalid');
  }
  const { servers } = result;
  const done = servers.filter((server) => server.outcome === 'done').length;
  if (done === servers.length) {
    return allDone(t, action);
  }
  return [
    t('myDevices.partly', { done, total: servers.length }),
    ...partLines(t, servers, action.device),
  ].join(' ');
}

/** The servers still pending, those where the device stays, and each refusal. */
function partLines(t: Translate, servers: readonly ServerOutcome[], device: string): string[] {
  const names = (outcome: ServerOutcome['outcome']) =>
    servers
      .filter((server) => server.outcome === outcome)
      .map((server) => server.name)
      .join(', ');
  const lines: string[] = [];
  if (names('pending') !== '') {
    lines.push(t('myDevices.outcomePending', { servers: names('pending'), device }));
  }
  if (names('lastDevice') !== '') {
    lines.push(t('myDevices.outcomeLast', { servers: names('lastDevice'), device }));
  }
  for (const server of servers) {
    if (server.outcome === 'failed') {
      const reason = failureText(t, server.reason);
      lines.push(t('myDevices.outcomeFailed', { servers: server.name, reason }));
    }
  }
  return lines;
}

function allDone(t: Translate, { kind, device }: { kind: DeviceActionKind; device: string }) {
  if (kind === 'rename') {
    return t('myDevices.renamedAll', { device });
  }
  return kind === 'revoke' ? t('myDevices.signedOutAll', { device }) : t('myDevices.signedOutThis');
}

/** A server's refusal in plain words. */
export function failureText(t: Translate, reason: ServerFailure['reason']): string {
  return reason === 'incompatible'
    ? t('failure.incompatibleServer')
    : failureMessage(t, { reason });
}
