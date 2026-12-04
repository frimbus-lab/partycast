import { describe, expect, it } from 'vitest';

import type { DeviceAction } from '../../shared/linked-devices';
import { createTranslator } from '../i18n/translate';
import { AMIGOS, DAY, GUILDA, linkedDevice, NOW, onServer } from '../test-support/linked';
import { actionText, aloneOn, canSignOut, deviceFacts, deviceName } from './device-text';

const { t } = createTranslator('en');
const formatDate = (seconds: number) => `day ${seconds / DAY}`;
const facts = (device: ReturnType<typeof linkedDevice>, list = [device]) =>
  deviceFacts(t, device, { list, now: NOW, formatDate });

describe('deviceName', () => {
  it('is the label, else what the device is', () => {
    expect(deviceName(t, linkedDevice('a', { label: 'Laptop' }))).toBe('Laptop');
    expect(deviceName(t, linkedDevice('a', { current: true }))).toBe('This device');
    expect(deviceName(t, linkedDevice('a'))).toBe('Unnamed device');
  });
});

describe('deviceFacts', () => {
  it('says when a device was linked, and by which listed device', () => {
    const desk = linkedDevice('desk', { label: 'Desktop' });
    const laptop = linkedDevice('laptop', { linkedAt: 10 * DAY, linkedBy: 'desk' });
    expect(facts(laptop, [desk, laptop])).toEqual(['Linked on day 10 by Desktop']);
    expect(facts({ ...laptop, linkedBy: 'gone' })).toEqual(['Linked on day 10']);
  });

  it('says a device only one server lists was added there', () => {
    const device = linkedDevice('x', {
      known: false,
      linkedAt: 3 * DAY,
      servers: [onServer(GUILDA)],
    });
    expect(facts(device)).toEqual([
      'Added on day 3',
      'Listed by A Guilda only: none of your linked devices knows it.',
    ]);
  });

  it('counts the days since a device was last active', () => {
    const today = Math.floor(NOW / DAY) * DAY;
    const active = (lastActiveAt: number) => facts(linkedDevice('a', { lastActiveAt }));
    expect(active(today)).toEqual(['Active today']);
    expect(active(today + DAY)).toEqual(['Active today']);
    expect(active(today - DAY)).toEqual(['Active yesterday']);
    expect(active(today - 5 * DAY)).toEqual(['Active 5 days ago']);
    expect(facts(linkedDevice('a'))).toEqual([]);
  });
});

describe('signing out', () => {
  const desk = linkedDevice('desk', { servers: [onServer(AMIGOS), onServer(GUILDA)] });
  const laptop = linkedDevice('laptop', { servers: [onServer(AMIGOS)] });

  it('finds the servers where a device is the only one signed in', () => {
    expect(aloneOn(desk, [desk, laptop]).map((server) => server.name)).toEqual(['A Guilda']);
    expect(aloneOn(laptop, [desk, laptop])).toEqual([]);
  });

  it('offers signing out only where it would reach a server', () => {
    expect(canSignOut(desk, [desk, laptop])).toBe(true);
    expect(canSignOut(desk, [desk])).toBe(false);
    const away = linkedDevice('away', { servers: [onServer(GUILDA, { standing: 'unreachable' })] });
    expect(canSignOut(away, [away])).toBe(true);
    const gone = linkedDevice('gone', { servers: [onServer(AMIGOS, { standing: 'revoked' })] });
    expect(canSignOut(gone, [gone, laptop])).toBe(false);
  });
});

describe('actionText', () => {
  const laptop = { kind: 'revoke', device: 'Laptop' } as const;
  const done = (servers: Extract<DeviceAction, { outcome: 'done' }>['servers']): DeviceAction => ({
    outcome: 'done',
    servers,
  });

  it('says nothing changed, or that the device is gone', () => {
    expect(actionText(t, laptop, { outcome: 'declined' })).toBe('Nothing was changed.');
    expect(actionText(t, laptop, { outcome: 'invalid' })).toBe(
      'That device is no longer in the list.',
    );
  });

  it('says an action reached every server', () => {
    const all = done([{ ...AMIGOS, outcome: 'done' }]);
    expect(actionText(t, laptop, all)).toBe('Laptop is signed out of every server.');
    expect(actionText(t, { kind: 'rename', device: 'Laptop' }, all)).toBe(
      'Renamed Laptop on every server.',
    );
    expect(actionText(t, { kind: 'signOut', device: 'This device' }, all)).toBe(
      'This device is signed out of its servers.',
    );
  });

  it('names what is pending, what stays and what was refused', () => {
    const result = done([
      { ...AMIGOS, outcome: 'done' },
      { ...GUILDA, outcome: 'pending' },
      { origin: 'https://c.example.com', name: 'C', outcome: 'lastDevice' },
      { origin: 'https://d.example.com', name: 'D', outcome: 'failed', reason: 'incompatible' },
      { origin: 'https://e.example.com', name: 'E', outcome: 'failed', reason: 'rate_limited' },
    ]);
    const text = actionText(t, laptop, result);
    expect(text).toContain('Done on 1 of 5 servers.');
    expect(text).toContain(
      'A Guilda: not reached yet. Laptop can still use them until they come back.',
    );
    expect(text).toContain('C: Laptop is your only device there, so it stays. Leave instead.');
    expect(text).toContain(`D: ${t('failure.incompatibleServer')}`);
    expect(text).toContain(`E: ${t('failure.rate_limited')}`);
  });

  it('names only the refusals when nothing is pending or kept', () => {
    const result = done([
      { ...AMIGOS, outcome: 'done' },
      { ...GUILDA, outcome: 'failed', reason: 'banned' },
    ]);
    expect(actionText(t, laptop, result)).toBe(
      `Done on 1 of 2 servers. A Guilda: ${t('failure.banned')}`,
    );
  });
});
