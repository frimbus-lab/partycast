import { describe, expect, it } from 'vitest';

import { recoveryLink } from './recovery-api';

const server = { origin: 'https://amigos.example.com', fingerprint: 'pc1-x' };
const CODE = 'ucq2fi5euwtkpkfjvkv2zlnov4';

describe('recoveryLink', () => {
  it('rebuilds a link to this server with its pinned fingerprint, the code in lowercase', () => {
    expect(recoveryLink(server, `${server.origin}/r/${CODE}#pc1-x`)).toBe(
      `${server.origin}/r/${CODE}#pc1-x`,
    );
    expect(recoveryLink(server, `${server.origin}/r/${CODE.toUpperCase()}#pc1-x`)).toBe(
      `${server.origin}/r/${CODE}#pc1-x`,
    );
  });

  it('refuses another server, another fingerprint or a malformed code', () => {
    for (const link of [
      `https://evil.example.com/r/${CODE}#pc1-x`,
      `${server.origin}/r/${CODE}#pc1-y`,
      `${server.origin}/i/${CODE}#pc1-x`,
      `${server.origin}/r/${CODE.slice(0, 25)}b#pc1-x`,
      `${server.origin}/r/${CODE}x#pc1-x`,
      `${server.origin}/r/../${CODE}#pc1-x`,
    ]) {
      expect(recoveryLink(server, link)).toBeUndefined();
    }
  });
});
