import { describe, expect, it, vi } from 'vitest';

import type { ProfileHandlers } from '../profile/handlers';
import { sharedProfileHandlers } from './profile';

function plain(): ProfileHandlers {
  const settled = () => Promise.resolve({} as never);
  return {
    setNickname: vi.fn(settled),
    pickPicture: vi.fn(),
    setPicture: vi.fn(settled),
    removePicture: vi.fn(settled),
    confirm: vi.fn(settled),
    picture: vi.fn(() => Promise.resolve(null)),
  };
}

describe('sharedProfileHandlers', () => {
  it('tells the siblings of each change the person makes, after it is kept', async () => {
    const sync = { profileChanged: vi.fn(() => Promise.resolve()) };
    const handlers = sharedProfileHandlers(plain(), sync);
    await handlers.setNickname('Ana');
    await handlers.setPicture(new Uint8Array(3));
    await handlers.removePicture();
    await handlers.confirm(['nickname']);
    expect(sync.profileChanged.mock.calls).toEqual([
      [{ picture: false }],
      [{ picture: true }],
      [{ picture: false }],
    ]);
  });

  it('tells nobody of a change refused, and survives siblings it cannot tell', async () => {
    const base = plain();
    vi.mocked(base.setNickname).mockRejectedValue(new TypeError('rules'));
    const sync = { profileChanged: vi.fn(() => Promise.reject(new Error('offline'))) };
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const handlers = sharedProfileHandlers(base, sync);
    await expect(handlers.setNickname(' ')).rejects.toThrow('rules');
    expect(sync.profileChanged).not.toHaveBeenCalled();
    await handlers.removePicture();
    await Promise.resolve();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});
