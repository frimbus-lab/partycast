// The recovery handlers check every argument the untrusted renderer sends, and copy only
// a recovery link of a joined server, which they clear from the clipboard later.

import { randomBytes } from 'node:crypto';

import { enrollmentCode, formatRecoveryLink } from '@partycast/identity';
import { describe, expect, it, vi } from 'vitest';

import type { ServerSummary } from '../../shared/servers';
import { FakeServer } from '../test-support/fake-server';
import { CLIPBOARD_CLEAR_MS, type RecoveryClipboard, recoveryHandlers } from './handlers';
import { RecoveryLinks } from './links';

const server = new FakeServer('https://amigos.example.com');
const joined: ServerSummary = {
  origin: server.origin,
  fingerprint: server.fingerprint,
  name: 'Os Amigos',
  addedAt: 0,
};
const link = formatRecoveryLink({
  origin: server.origin,
  code: enrollmentCode(randomBytes(16)),
  fingerprint: server.fingerprint,
});

function setup() {
  const service = {
    inspect: vi.fn(() => Promise.resolve({ ok: false, reason: 'unreachable' } as const)),
    redeem: vi.fn(() => Promise.resolve({ ok: false, reason: 'cancelled' } as const)),
  };
  let text = '';
  let pending: (() => void) | undefined;
  const clipboard: RecoveryClipboard = {
    writeText: (value) => {
      text = value;
    },
    readText: () => Promise.resolve(text),
    clear: () => {
      text = '';
    },
    later: (run, ms) => {
      expect(ms).toBe(CLIPBOARD_CLEAR_MS);
      pending = run;
    },
  };
  const links = new RecoveryLinks(() => undefined);
  const handlers = recoveryHandlers({ service, links, servers: () => [joined], clipboard });
  const clipboardText = () => text;
  const elapse = async () => {
    pending?.();
    await Promise.resolve();
    await Promise.resolve();
  };
  return { service, links, handlers, clipboard, clipboardText, elapse };
}

describe('recoveryHandlers', () => {
  it('keeps a pasted link and answers its handle, not the code', () => {
    const { handlers, links } = setup();
    const handle = handlers.open(link);
    expect(handle).not.toContain(link.split('/r/')[1]?.slice(0, 26) ?? '');
    expect(links.get(handle ?? '')).toBeDefined();
    expect(handlers.open(42)).toBeNull();
    expect(handlers.take()).toBeNull();
  });

  it('refuses malformed handles and labels before the service sees them', async () => {
    const { handlers, service } = setup();
    expect(await handlers.inspect(7)).toEqual({ ok: false, reason: 'invalid_link' });
    expect(await handlers.redeem('h'.repeat(65), 'Phone')).toEqual({
      ok: false,
      reason: 'invalid_link',
    });
    expect(await handlers.redeem('h', 3)).toEqual({ ok: false, reason: 'invalid_request' });
    expect(await handlers.redeem('h', '⠀')).toEqual({ ok: false, reason: 'invalid_nickname' });
    expect(service.redeem).not.toHaveBeenCalled();
  });

  it('passes a trimmed label, or none for an empty one', async () => {
    const { handlers, service } = setup();
    await handlers.redeem('h', '  Phone ');
    await handlers.redeem('h', '   ');
    expect(service.redeem.mock.calls).toEqual([
      ['h', 'Phone'],
      ['h', null],
    ]);
    await handlers.inspect('h');
    expect(service.inspect).toHaveBeenCalledWith('h');
  });

  it('answers unexpected when the service throws, logging no link', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { handlers, service } = setup();
    service.inspect.mockRejectedValueOnce(new TypeError(link));
    expect(await handlers.inspect('h')).toEqual({ ok: false, reason: 'unexpected' });
    expect(JSON.stringify(error.mock.calls)).not.toContain(link);
  });

  it('discards a link by handle and ignores anything else', () => {
    const { handlers, links } = setup();
    const handle = handlers.open(link) ?? '';
    handlers.discard(5);
    handlers.discard(handle);
    expect(links.get(handle)).toBeUndefined();
  });

  it('copies a joined server’s recovery link, then clears it if still there', async () => {
    const { handlers, clipboardText, elapse } = setup();
    expect(handlers.copyLink(server.origin, link)).toEqual({ ok: true, value: null });
    expect(clipboardText()).toBe(link);
    await elapse();
    expect(clipboardText()).toBe('');
  });

  it('leaves the clipboard alone once something else was copied', async () => {
    const { handlers, clipboard, clipboardText, elapse } = setup();
    handlers.copyLink(server.origin, link);
    clipboard.writeText('lunch at noon');
    await elapse();
    expect(clipboardText()).toBe('lunch at noon');
  });

  it('copies nothing but an exact recovery link of a joined server', () => {
    const { handlers, clipboardText } = setup();
    const other = new FakeServer('https://other.example.com');
    const foreign = link.replace(server.fingerprint, other.fingerprint);
    for (const [origin, text] of [
      ['https://other.example.com', link],
      [server.origin, foreign],
      [server.origin, link.replace('/r/', '/i/')],
      [server.origin, `${link} `],
      [server.origin, 12],
    ] as const) {
      expect(handlers.copyLink(origin, text)).toEqual({ ok: false, reason: 'invalid_request' });
    }
    expect(clipboardText()).toBe('');
  });
});
