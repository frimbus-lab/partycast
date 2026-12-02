import { Room } from 'livekit-client';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { installTestHooks, TestRooms } from './test-hooks';

afterEach(() => {
  delete window.partycastTest;
});

/** Rooms with one made, whose full reconnect and leave requests are only recorded. */
function rooms() {
  const room = new Room();
  const simulate = vi.spyOn(room, 'simulateScenario').mockResolvedValue();
  const leave = vi.fn();
  room.engine.client.onLeave = leave;
  const made = new TestRooms();
  made.made(room);
  return { made, simulate, leave };
}

describe('the end-to-end test hooks', () => {
  it('are not there at all when the main process does not allow them, as when packaged', async () => {
    await installTestHooks(() => Promise.resolve(false), window, rooms().made);
    expect(window.partycastTest).toBeUndefined();
    expect('partycastTest' in window).toBe(false);
  });

  it('force a full reconnect of the latest voice room, or ask it to reconnect, when allowed', async () => {
    const { made, simulate, leave } = rooms();
    await installTestHooks(() => Promise.resolve(true), window, made);
    await window.partycastTest?.fullReconnect();
    expect(simulate).toHaveBeenCalledWith('full-reconnect');
    await window.partycastTest?.leaveAndReconnect();
    expect(leave).toHaveBeenCalledWith(expect.objectContaining({ action: 2 }));
  });

  it('refuse to reconnect outside voice', async () => {
    await installTestHooks(() => Promise.resolve(true), window, new TestRooms());
    await expect(window.partycastTest?.fullReconnect()).rejects.toThrow('Not in voice');
  });
});
