// The recovery inbox: links from the operating system or pasted, kept by handle, so the
// code never has to reach the renderer.

import { randomBytes } from 'node:crypto';

import { enrollmentCode, formatRecoveryAppLink, formatRecoveryLink } from '@partycast/identity';
import { describe, expect, it, vi } from 'vitest';

import { FakeServer } from '../test-support/fake-server';
import { findRecoveryAppLink, RecoveryLinks } from './links';

const server = new FakeServer('https://amigos.example.com');
const link = {
  origin: server.origin,
  code: enrollmentCode(randomBytes(16)),
  fingerprint: server.fingerprint,
};
const web = formatRecoveryLink(link);
const app = formatRecoveryAppLink(link) ?? '';

function counter() {
  let next = 0;
  return () => `handle-${++next}`;
}

describe('findRecoveryAppLink', () => {
  it('takes the last recovery app link on a command line, and nothing else', () => {
    const invitation = `partycast://amigos.example.com/i/abc#${server.fingerprint}`;
    expect(findRecoveryAppLink(['/usr/bin/partycast', invitation, app])).toEqual(link);
    expect(findRecoveryAppLink([web, invitation])).toBeUndefined();
    expect(findRecoveryAppLink([`${app} `, `${app}?x`])).toBeUndefined();
  });
});

describe('RecoveryLinks', () => {
  it('keeps a delivered link under a handle the renderer takes once', () => {
    const notify = vi.fn();
    const links = new RecoveryLinks(notify, counter());
    links.offer(['--flag', app]);
    expect(notify).toHaveBeenCalledOnce();
    const handle = links.take();
    expect(handle).toBe('handle-1');
    expect(links.take()).toBeNull();
    expect(links.get(handle ?? '')).toEqual(link);
  });

  it('ignores a command line without a recovery link', () => {
    const notify = vi.fn();
    const links = new RecoveryLinks(notify, counter());
    links.offer(['partycast://amigos.example.com/r/short#pc1-x']);
    expect(notify).not.toHaveBeenCalled();
    expect(links.take()).toBeNull();
  });

  it('keeps a pasted link of either form, and refuses anything else', () => {
    const links = new RecoveryLinks(() => undefined, counter());
    expect(links.open(web)).toBe('handle-1');
    expect(links.open(app)).toBe('handle-2');
    expect(links.open(web.replace('/r/', '/i/'))).toBeNull();
    expect(links.open(`${web}${'x'.repeat(2048)}`)).toBeNull();
  });

  it('forgets a discarded link, and the oldest beyond four', () => {
    const links = new RecoveryLinks(() => undefined, counter());
    links.offer([app]);
    links.discard('handle-1');
    expect(links.get('handle-1')).toBeUndefined();
    expect(links.take()).toBeNull();
    for (let i = 0; i < 5; i += 1) {
      links.open(web);
    }
    expect(links.get('handle-2')).toBeUndefined();
    expect(links.get('handle-3')).toEqual(link);
    expect(links.get('handle-6')).toEqual(link);
  });

  it('names links with unguessable handles by default', () => {
    const links = new RecoveryLinks(() => undefined);
    const [a, b] = [links.open(web), links.open(web)];
    expect(a).toMatch(/^[\w-]{22}$/);
    expect(a).not.toBe(b);
  });
});
