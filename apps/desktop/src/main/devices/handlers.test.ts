import { describe, expect, it, vi } from 'vitest';

import { deviceHandlers } from './handlers';

function setUp() {
  const service = {
    list: vi.fn(() => Promise.resolve({ devices: [] })),
    rename: vi.fn(() => Promise.resolve({ outcome: 'declined' as const })),
    revoke: vi.fn(() => Promise.resolve({ outcome: 'declined' as const })),
    signOut: vi.fn(() => Promise.resolve({ outcome: 'declined' as const })),
    updated: vi.fn(),
    revoked: vi.fn(() => Promise.resolve(true)),
  };
  return { service, handlers: deviceHandlers(service) };
}

describe('deviceHandlers', () => {
  it('passes well-formed requests on', async () => {
    const { service, handlers } = setUp();
    expect(await handlers.list()).toEqual({ devices: [] });
    await handlers.rename('ref', 'Desk');
    await handlers.revoke('ref');
    await handlers.signOut();
    handlers.updated('https://amigos.example.com');
    expect(await handlers.revoked('https://amigos.example.com')).toBe(true);
    expect(service.rename).toHaveBeenCalledWith('ref', 'Desk');
    expect(service.revoke).toHaveBeenCalledWith('ref');
    expect(service.signOut).toHaveBeenCalled();
    expect(service.updated).toHaveBeenCalledWith('https://amigos.example.com');
  });

  it('refuses malformed arguments from the renderer without calling the service', async () => {
    const { service, handlers } = setUp();
    expect(await handlers.rename(7, 'Desk')).toEqual({ outcome: 'invalid' });
    expect(await handlers.rename('ref', 'x'.repeat(257))).toEqual({ outcome: 'invalid' });
    expect(await handlers.revoke('r'.repeat(65))).toEqual({ outcome: 'invalid' });
    handlers.updated('http://amigos.example.com');
    expect(await handlers.revoked({})).toBe(false);
    expect(service.rename).not.toHaveBeenCalled();
    expect(service.revoke).not.toHaveBeenCalled();
    expect(service.updated).not.toHaveBeenCalled();
    expect(service.revoked).not.toHaveBeenCalled();
  });

  it('logs what the service did not foresee, and lets the renderer see it', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { service, handlers } = setUp();
    service.list.mockRejectedValue(new Error('disk'));
    await expect(handlers.list()).rejects.toThrow('disk');
    expect(error).toHaveBeenCalledWith('Could not list the devices', expect.any(Error));
  });
});
