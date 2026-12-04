import { describe, expect, it, vi } from 'vitest';

import { siblingHandlers } from './handlers';

const REF = '0b8c4f0e-4a3f-4b7a-9d3e-6f1f2d3c4b5a';
const ORIGIN = 'https://amigos.example.com';

function handlers() {
  const sync = {
    inbox: vi.fn(),
    notices: vi.fn(() => []),
    retry: vi.fn(() => Promise.resolve('joined' as const)),
    dismiss: vi.fn(() => Promise.resolve(true)),
    shareServer: vi.fn(() => Promise.resolve('shared' as const)),
  };
  return { sync, handlers: siblingHandlers(sync) };
}

describe('siblingHandlers', () => {
  it('passes on well-formed arguments', async () => {
    const { sync, handlers: h } = handlers();
    h.inbox(ORIGIN);
    expect(sync.inbox).toHaveBeenCalledWith(ORIGIN);
    expect(await h.notices()).toEqual([]);
    expect(await h.retryNotice(REF)).toBe('joined');
    expect(await h.dismissNotice(REF)).toBe(true);
    expect(await h.shareServer(ORIGIN)).toBe('shared');
  });

  it.each([7, 'x', `${ORIGIN}/path`, 'a'.repeat(3000), null])(
    'does nothing with a malformed argument: %j',
    async (value) => {
      const { sync, handlers: h } = handlers();
      h.inbox(value);
      expect(await h.retryNotice(value)).toBe('invalid');
      expect(await h.dismissNotice(value)).toBe(false);
      expect(await h.shareServer(value)).toBe('nothing');
      expect(sync.inbox).not.toHaveBeenCalled();
      expect(sync.retry).not.toHaveBeenCalled();
      expect(sync.shareServer).not.toHaveBeenCalled();
    },
  );

  it('logs a failure it did not foresee, and passes it on', async () => {
    const { sync, handlers: h } = handlers();
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    sync.retry.mockRejectedValue(new Error('boom'));
    await expect(h.retryNotice(REF)).rejects.toThrow('boom');
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });
});
