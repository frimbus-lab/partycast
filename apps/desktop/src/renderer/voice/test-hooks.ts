// Hooks for the end-to-end tests into the voice room (issue #32), defined only when the
// main process allows them, which it does only for a build that is not packaged. The
// LiveKit end-to-end suite forces a full reconnect through them, as a lost signal
// connection does, and checks that the videos watched carry on.

import type { Room } from 'livekit-client';

import type { TestHooks } from '../../shared/test-hooks';

/** The latest LiveKit room a voice session made, for the hooks. */
export class TestRooms {
  private latest: Room | undefined;

  /** Keeps `room` as the one the hooks act on. */
  readonly made = (room: Room): void => {
    this.latest = room;
  };

  /** The room the hooks act on: the latest made, if any. */
  current(): Room | undefined {
    return this.latest;
  }
}

/** Defines `window.partycastTest` if `allowed` says so; otherwise nothing at all. */
export async function installTestHooks(
  allowed: () => Promise<boolean>,
  target: Window,
  rooms: TestRooms,
): Promise<void> {
  if (!(await allowed())) {
    return;
  }
  const room = () => {
    const current = rooms.current();
    if (!current) {
      throw new Error('Not in voice');
    }
    return current;
  };
  const hooks: TestHooks = {
    fullReconnect: async () => room().simulateScenario('full-reconnect'),
    leaveAndReconnect: async () => askToReconnect(room()),
  };
  target.partycastTest = hooks;
}

/** LiveKit's leave request action that asks a client to join again (`LeaveRequest.Action`). */
const RECONNECT = 2;

/**
 * Hands the room the leave request a server sends to move a client, as livekit-client's
 * own `force-tcp` simulation does; LiveKit 1.13 ignores its `leave-full-reconnect` scenario.
 */
function askToReconnect(room: Room): void {
  const signal = room.engine.client;
  type Leave = Parameters<NonNullable<typeof signal.onLeave>>[0];
  signal.onLeave?.({ action: RECONNECT, reason: 0 } as Leave);
}
