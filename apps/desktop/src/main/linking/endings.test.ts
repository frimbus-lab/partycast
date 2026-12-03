// Every way a pairing ends, on both devices, and a relay that tampers with what it
// forwards: the comparison differs, or the pairing ends.

import { describe, expect, it } from 'vitest';

import type { LinkingEnd } from '../../shared/device-linking';
import type { FakeRelay, Side } from '../test-support/fake-relay';
import { FakeServer } from '../test-support/fake-server';
import { guestDevice, hostDevice, openPairing, recordedProgress } from '../test-support/linking';
import { COMPARISON_TIMEOUT_MS } from './comparison';
import { GUEST_LIFETIME_MS, runGuest } from './guest';
import { runHost } from './host';
import { PairingEnded } from './relay';

type Devices = {
  host: Awaited<ReturnType<typeof hostDevice>>;
  guest: Awaited<ReturnType<typeof guestDevice>>;
  relay: FakeRelay;
};

/** Runs both sides; `arrange` changes the devices first, `during` acts once both started. */
async function pair(
  arrange: (devices: Devices) => void = () => undefined,
  during: (devices: Devices & { abort: () => void }) => Promise<void> = async () => undefined,
) {
  const fakes: [FakeServer, FakeServer] = [
    new FakeServer('https://a.example'),
    new FakeServer('https://b.example'),
  ];
  const host = await hostDevice(fakes);
  const guest = await guestDevice(fakes);
  const relay = fakes[0].linking.relay;
  arrange({ host, guest, relay });
  const { slot, target } = await openPairing(host);
  const hostSide = recordedProgress('host');
  const guestSide = recordedProgress('guest');
  const hostAbort = new AbortController();
  const runs = Promise.allSettled([
    runHost(host.ports, { slot, progress: hostSide.progress, signal: hostAbort.signal }),
    runGuest(guest.ports, {
      target,
      label: 'Laptop',
      progress: guestSide.progress,
      signal: new AbortController().signal,
    }),
  ]);
  await during({ host, guest, relay, abort: () => hostAbort.abort() });
  const [hostResult, guestResult] = await runs;
  return { host, guest, slot, ends: [endOf(hostResult), endOf(guestResult)] };
}

function endOf(result: PromiseSettledResult<unknown>): LinkingEnd | 'done' | 'error' {
  if (result.status === 'fulfilled') {
    return 'done';
  }
  return result.reason instanceof PairingEnded ? result.reason.reason : 'error';
}

/** A dialog that stays open until it is aborted, resolving its signal when asked. */
function openDialog() {
  let opened!: (signal: AbortSignal) => void;
  const asked = new Promise<AbortSignal>((resolve) => {
    opened = resolve;
  });
  const dialog = (_: unknown, signal: AbortSignal) => {
    opened(signal);
    return new Promise<boolean>(() => undefined);
  };
  return { asked, dialog };
}

const json = (data: string) =>
  JSON.parse(Buffer.from(data, 'base64url').toString()) as Record<string, string>;
const data = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');

describe('how a pairing ends', () => {
  it('ends when the host says the digits differ', async () => {
    const { ends } = await pair(({ host }) => host.compare.mockResolvedValue(false));
    expect(ends).toEqual(['declined', 'peerLeft']);
  });

  it('ends when the guest says no, and closes the host’s open dialog', async () => {
    const { asked, dialog } = openDialog();
    const { ends } = await pair(
      ({ host, guest }) => {
        host.compare.mockImplementation(dialog);
        guest.compare.mockResolvedValue(false);
      },
      async () => {
        await asked;
      },
    );
    expect(ends).toEqual(['peerLeft', 'declined']);
    expect((await asked).aborted).toBe(true);
  });

  it('ends when the host declines the step-up, before anything is shared', async () => {
    const { host, guest, ends } = await pair(({ host }) => {
      host.confirm.answer = false;
    });
    expect(ends).toEqual(['declined', 'peerLeft']);
    expect(guest.registry.list()).toEqual([]);
    expect(host.directory.siblings).toEqual([]);
  });

  it('times out when nobody answers the digits in 2 minutes', async () => {
    const { asked, dialog } = openDialog();
    const { ends } = await pair(
      ({ host }) => host.compare.mockImplementation(dialog),
      async ({ host }) => {
        await asked;
        host.timers.advance(COMPARISON_TIMEOUT_MS);
      },
    );
    expect(ends).toEqual(['timedOut', 'peerLeft']);
  });

  it('ends as expired when the relay ends the slot', async () => {
    const { asked, dialog } = openDialog();
    const { ends } = await pair(
      ({ host }) => host.compare.mockImplementation(dialog),
      async ({ relay }) => {
        await asked;
        relay.expireAll();
      },
    );
    expect(ends).toEqual(['expired', 'expired']);
  });

  it('ends as cancelled on the device that cancelled', async () => {
    const { asked, dialog } = openDialog();
    const { ends } = await pair(
      ({ host }) => host.compare.mockImplementation(dialog),
      async ({ abort }) => {
        await asked;
        abort();
      },
    );
    expect(ends).toEqual(['cancelled', 'peerLeft']);
  });

  it('is refused when the relay turns a side away', async () => {
    const { ends } = await pair(
      ({ relay }) => {
        relay.refuse.guest = 4004;
      },
      async ({ abort }) => abort(),
    );
    expect(ends).toEqual(['cancelled', 'refused']);
  });
});

describe('a guest that waits too long', () => {
  it('gives up once a slot could no longer be open', async () => {
    const fakes: [FakeServer] = [new FakeServer('https://a.example')];
    const host = await hostDevice(fakes);
    const guest = await guestDevice(fakes);
    const { target } = await openPairing(host);
    const { progress } = recordedProgress('guest');
    const signal = new AbortController().signal;
    const run = runGuest(guest.ports, { target, label: null, progress, signal });
    guest.timers.advance(GUEST_LIFETIME_MS);
    await expect(run).rejects.toEqual(new PairingEnded('expired'));
  });

  it('is refused for a slot the relay does not know', async () => {
    const fakes: [FakeServer] = [new FakeServer('https://a.example')];
    const guest = await guestDevice(fakes);
    const target = { invite: { relay: fakes[0].origin, slot: '00000000' }, name: 'A' };
    const { progress } = recordedProgress('guest');
    const signal = new AbortController().signal;
    await expect(runGuest(guest.ports, { target, label: null, progress, signal })).rejects.toEqual(
      new PairingEnded('refused'),
    );
  });
});

/** A relay that rewrites `side`'s frame number `index` with `rewrite`. */
function tamperWith(
  relay: FakeRelay,
  side: Side,
  index: number,
  rewrite: (frame: string) => string[],
) {
  relay.tamper = (from, frame, at) => (from === side && at === index ? rewrite(frame) : [frame]);
}

describe('a relay that tampers', () => {
  it('cannot change the guest’s revealed key: the commitment breaks', async () => {
    const { host, ends } = await pair(({ host, relay }) =>
      tamperWith(relay, 'guest', 1, (frame) => {
        const reveal = json(frame);
        const other = host.directory.self.boxKey;
        return [data({ ...reveal, key: other })];
      }),
    );
    expect(ends).toEqual(['tampered', 'peerLeft']);
    expect(host.compare).not.toHaveBeenCalled();
  });

  it('that swaps in its own key makes the digits differ, and nothing opens', async () => {
    const { host, guest, ends } = await pair(({ guest, relay }) =>
      tamperWith(relay, 'host', 0, (frame) => [
        data({ ...json(frame), key: guest.directory.self.boxKey }),
      ]),
    );
    const digits = (dialog: typeof host.compare) =>
      (dialog.mock.calls[0]?.[0] as { digits: string } | undefined)?.digits;
    expect(digits(host.compare)).not.toBe(digits(guest.compare));
    expect(ends[0]).toBe('undecryptable');
    expect(guest.registry.list()).toEqual([]);
  });

  it('cannot replay a frame', async () => {
    const { ends } = await pair(({ relay }) => tamperWith(relay, 'guest', 2, (f) => [f, f]));
    expect(ends).toEqual(['undecryptable', 'peerLeft']);
  });

  it('cannot reorder frames', async () => {
    const { ends } = await pair(({ relay }) => {
      let held: string | undefined;
      relay.tamper = (from, frame, at) => {
        if (from !== 'guest' || at < 3 || at > 4) {
          return [frame];
        }
        if (at === 3) {
          held = frame;
          return [];
        }
        return [frame, held as string];
      };
    });
    expect(ends[0]).toBe('undecryptable');
  });

  it('cannot drop a frame unnoticed', async () => {
    const { ends } = await pair(({ relay }) => tamperWith(relay, 'guest', 3, () => []));
    expect(ends[0]).toBe('undecryptable');
  });

  it('cannot truncate the bundle', async () => {
    const { guest, ends } = await pair(({ relay }) =>
      tamperWith(relay, 'host', 1, (frame) => {
        const bytes = Buffer.from(frame, 'base64url');
        return [bytes.subarray(0, bytes.length - 30).toString('base64url')];
      }),
    );
    expect(ends[1]).toBe('undecryptable');
    expect(guest.registry.list()).toEqual([]);
  });
});
