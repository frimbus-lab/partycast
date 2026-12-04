import { describe, expect, it } from 'vitest';

import type { LinkingEnd, LinkingPhase } from '../../shared/device-linking';
import { createTranslator } from '../i18n/translate';
import { AMIGOS, linkingState, linkServer } from '../test-support/linked';
import { isOver, phaseText, serverText } from './linking-text';

const { t } = createTranslator('en');

describe('phaseText', () => {
  const phase = (role: 'host' | 'guest', value: LinkingPhase, peer: string | null = null) =>
    phaseText(t, linkingState({ role, phase: value, peer }));

  it('follows the host through each phase', () => {
    expect(phase('host', 'waiting')).toBe('Waiting for the new device…');
    expect(phase('host', 'comparing')).toContain('six digits');
    expect(phase('host', 'transferring')).toBe('Sharing your servers with the new device…');
    expect(phase('host', 'enrolling', 'Laptop')).toBe('Signing Laptop in to your servers…');
    expect(phase('host', 'done', 'Laptop')).toBe('Laptop is linked.');
  });

  it('follows the new device through each phase', () => {
    expect(phase('guest', 'waiting')).toBe('Connecting to your other device…');
    expect(phase('guest', 'transferring')).toBe('Receiving your servers from your other device…');
    expect(phase('guest', 'enrolling')).toBe('Signing in to your servers…');
    expect(phase('guest', 'done', 'Desktop')).toBe('This device is linked to Desktop.');
  });

  it('says why a pairing ended', () => {
    const ended = (end?: LinkingEnd) =>
      phaseText(t, linkingState({ phase: 'ended', ...(end ? { end } : {}) }));
    expect(ended('expired')).toBe('The code ran out after 10 minutes. Start again for a new one.');
    expect(ended('tampered')).toContain('intercept');
    expect(ended()).toBe('Something went wrong on this device. The app’s logs say what.');
  });

  it('knows when a pairing is over', () => {
    expect(isOver(linkingState({ phase: 'done' }))).toBe(true);
    expect(isOver(linkingState({ phase: 'ended' }))).toBe(true);
    expect(isOver(linkingState({ phase: 'enrolling' }))).toBe(false);
  });
});

describe('serverText', () => {
  it('says where the new device stands on a server', () => {
    expect(serverText(t, linkServer(AMIGOS, { status: 'joined' }))).toBe('Joined');
    expect(serverText(t, linkServer(AMIGOS, { status: 'notInvited' }))).toBe(
      'Not invited yet; it follows later',
    );
  });

  it('names a failure in plain words, an unknown one as internal', () => {
    const failed = (reason?: string) =>
      serverText(t, linkServer(AMIGOS, { status: 'failed', ...(reason ? { reason } : {}) }));
    expect(failed('banned')).toBe(`Failed: ${t('failure.banned')}`);
    expect(failed('something_new')).toBe(`Failed: ${t('failure.internal')}`);
    expect(failed()).toBe(`Failed: ${t('failure.internal')}`);
  });
});
