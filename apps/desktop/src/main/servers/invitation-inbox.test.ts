import { describe, expect, it, vi } from 'vitest';

import { InvitationInbox } from './invitation-inbox';

const FINGERPRINT = 'pc1-kzdvvj2umnduyauf35o36k6kw462mujv';

describe('InvitationInbox', () => {
  it('holds the latest app link, as a web link, until it is taken once', () => {
    const notify = vi.fn();
    const inbox = new InvitationInbox(notify);
    expect(inbox.take()).toBeNull();
    inbox.offer(['partycast', `partycast://a.example/i/one#${FINGERPRINT}`]);
    inbox.offer([`partycast://localhost:8480/i/two#${FINGERPRINT}`]);
    expect(notify).toHaveBeenCalledTimes(2);
    expect(inbox.take()).toBe(`http://localhost:8480/i/two#${FINGERPRINT}`);
    expect(inbox.take()).toBeNull();
  });

  it('ignores command lines without a valid app link', () => {
    const notify = vi.fn();
    const inbox = new InvitationInbox(notify);
    inbox.offer(['partycast', '--user-data-dir=/tmp/x', `https://a.example/i/one#${FINGERPRINT}`]);
    inbox.offer(['partycast://a.example/i/one#pc1-bad']);
    expect(notify).not.toHaveBeenCalled();
    expect(inbox.take()).toBeNull();
  });

  it('remembers the links the operating system delivered, even once taken', () => {
    const inbox = new InvitationInbox(() => undefined);
    const links = Array.from(
      { length: 20 },
      (_, n) => `partycast://a.example/i/c${n}#${FINGERPRINT}`,
    );
    for (const link of links) {
      inbox.offer([link]);
    }
    inbox.take();
    expect(inbox.wasOpened(`https://a.example/i/c19#${FINGERPRINT}`)).toBe(true);
    expect(inbox.wasOpened(`https://a.example/i/c4#${FINGERPRINT}`)).toBe(true);
    expect(inbox.wasOpened(`https://a.example/i/c3#${FINGERPRINT}`)).toBe(false);
    expect(inbox.wasOpened(`https://b.example/i/c19#${FINGERPRINT}`)).toBe(false);
  });
});
