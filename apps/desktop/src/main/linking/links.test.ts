import { describe, expect, it, vi } from 'vitest';

import { findPairingLink, PairingLinks } from './links';

const FINGERPRINT = 'pc1-kzdvvj2umnduyauf35o36k6kw462mujv';
const LINK = `partycast://amigos.example.com/link/1T0R7K9M#${FINGERPRINT}`;

describe('findPairingLink', () => {
  it('finds the last pairing app link among a command line', () => {
    const other = `partycast://other.example/link/K7QM4XRT#${FINGERPRINT}`;
    expect(findPairingLink(['app', LINK, '--flag', other])).toBe(other);
  });

  it('ignores invitations, short codes and links that are not canonical', () => {
    expect(
      findPairingLink([
        `partycast://amigos.example.com/i/abc#${FINGERPRINT}`,
        '1T0R-7K9M@amigos.example.com',
        `partycast://amigos.example.com/link/1t0r7k9m#${FINGERPRINT}`,
        `https://amigos.example.com/link/1T0R7K9M#${FINGERPRINT}`,
      ]),
    ).toBeUndefined();
  });
});

describe('PairingLinks', () => {
  it('holds the latest link once and tells the window', () => {
    const notify = vi.fn();
    const links = new PairingLinks(notify);
    links.offer(['app']);
    expect(notify).not.toHaveBeenCalled();
    links.offer([LINK]);
    expect(notify).toHaveBeenCalledOnce();
    expect(links.take()).toBe(LINK);
    expect(links.take()).toBeNull();
  });

  it('keeps only the latest of several links', () => {
    const links = new PairingLinks(() => undefined);
    const later = `partycast://other.example/link/1T0R7K9M#${FINGERPRINT}`;
    links.offer([LINK]);
    links.offer([later]);
    expect(links.take()).toBe(later);
    expect(links.take()).toBeNull();
  });
});
