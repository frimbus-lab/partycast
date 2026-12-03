import { describe, expect, it, vi } from 'vitest';

import { linkingHandlers } from './handlers';

function handlers() {
  const service = {
    start: vi.fn(() => Promise.resolve({ outcome: 'noRelay' as const })),
    join: vi.fn(() => Promise.resolve({ outcome: 'cancelled' as const })),
    cancel: vi.fn(),
    state: vi.fn(() => null),
    retry: vi.fn(() => Promise.resolve('joined' as const)),
  };
  const links = { take: vi.fn(() => 'partycast://a.example/link/K7QM4XRT#pc1-x') };
  return { service, links, api: linkingHandlers(service, links) };
}

describe('linkingHandlers', () => {
  it('passes well-formed calls through', async () => {
    const { service, api } = handlers();
    expect(await api.start()).toEqual({ outcome: 'noRelay' });
    expect(await api.join('K7QM-4XRT@a.example', 'Laptop')).toEqual({ outcome: 'cancelled' });
    expect(service.join).toHaveBeenCalledWith('K7QM-4XRT@a.example', 'Laptop');
    expect(await api.retry('https://a.example')).toBe('joined');
    api.cancel();
    expect(service.cancel).toHaveBeenCalled();
    expect(api.state()).toBeNull();
    expect(api.takeLink()).toContain('partycast://');
  });

  it.each([
    [42, 'Laptop', 'invalidCode'],
    ['x'.repeat(513), 'Laptop', 'invalidCode'],
    ['K7QM-4XRT@a.example', null, 'invalidLabel'],
    ['K7QM-4XRT@a.example', 'x'.repeat(257), 'invalidLabel'],
  ])('refuses join(%j, %j) unsent', async (code, label, outcome) => {
    const { service, api } = handlers();
    expect(await api.join(code, label)).toEqual({ outcome });
    expect(service.join).not.toHaveBeenCalled();
  });

  it('refuses a retry for anything but an origin', async () => {
    const { service, api } = handlers();
    expect(await api.retry('https://a.example/path')).toBe('failed');
    expect(await api.retry(1)).toBe('failed');
    expect(service.retry).not.toHaveBeenCalled();
  });

  it('logs an unforeseen failure by its name only, and rejects', async () => {
    const { service, api } = handlers();
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    service.start.mockRejectedValue(new RangeError('secret detail'));
    await expect(api.start()).rejects.toThrow('secret detail');
    expect(error).toHaveBeenCalledWith('Could not start linking (RangeError)');
    error.mockRestore();
  });
});
