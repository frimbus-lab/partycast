// A pairing relay in memory, behind the `ConnectRelay` port, as joining §6 describes it:
// one host and one guest per slot, `peer`, `data` kept until the other side arrives,
// `end` after what was forwarded, the limits, and the close codes. Events arrive on
// later microtasks, as a socket's would. `tamper` lets a test play a hostile relay that
// changes, drops, replays or reorders frames; `refuse` one that turns a side away.

import { PAIRING_CLOSE, type PairingEnd, type PairingFrame } from '@partycast/protocol';

import { RELAY_LIMITS } from '../linking/relay';
import type { ConnectRelay, RelaySocket, RelaySocketEvents } from '../linking/relay-socket';

export type Side = 'host' | 'guest';

interface Seat {
  readonly events: RelaySocketEvents;
  closed: boolean;
}

interface Slot {
  readonly seats: Partial<Record<Side, Seat>>;
  readonly waiting: Record<Side, string[]>;
  readonly counts: Record<Side, number> & { bytes: number };
  ended: boolean;
}

const later = (run: () => void) => queueMicrotask(run);

export class FakeRelay {
  /** The data frames each side sent, base64url, in order, before any tampering. */
  readonly sent: Record<Side, string[]> = { host: [], guest: [] };
  /** Rewrites each data frame from `from` into the frames forwarded: none drops it. */
  tamper: ((from: Side, data: string, index: number) => string[]) | undefined;
  /** Closes a side with this code when it says who it is, instead of seating it. */
  refuse: Partial<Record<Side, number>> = {};
  /** The token a host must present. */
  token: string | undefined;
  private readonly slots = new Map<string, Slot>();

  /** Opens `slot` for one host and one guest. */
  open(slot: string): void {
    this.slots.set(slot, {
      seats: {},
      waiting: { host: [], guest: [] },
      counts: { host: 0, guest: 0, bytes: 0 },
      ended: false,
    });
  }

  /** Ends every slot as the relay would at its expiry. */
  expireAll(): void {
    for (const slot of this.slots.values()) {
      this.end(slot, 'expired');
    }
  }

  readonly connect: ConnectRelay = (url, events) => {
    const name = /\/api\/v1\/pairing\/([^/]+)$/.exec(url)?.[1] ?? '';
    const slot = this.slots.get(name);
    let side: Side | undefined;
    const socket: RelaySocket = {
      send: (text) => later(() => this.receive(slot, { side, events }, text, (s) => (side = s))),
      close: () => later(() => this.leave(slot, side, events)),
    };
    later(() => (slot && !slot.ended ? events.open() : events.closed(1006)));
    return socket;
  };

  private receive(
    slot: Slot | undefined,
    from: { side: Side | undefined; events: RelaySocketEvents },
    text: string,
    seat: (side: Side) => void,
  ): void {
    if (!slot || slot.ended) {
      return;
    }
    const frame = JSON.parse(text) as PairingFrame;
    if (from.side === undefined) {
      this.claim(slot, frame, from.events, seat);
    } else if (frame.type === 'data') {
      this.forward(slot, from.side, frame.data);
    }
  }

  private claim(
    slot: Slot,
    frame: PairingFrame,
    events: RelaySocketEvents,
    seat: (s: Side) => void,
  ) {
    const side = frame.type === 'host' || frame.type === 'guest' ? frame.type : undefined;
    const refusal = side && this.refuse[side];
    if (!side || refusal || slot.seats[side]) {
      events.closed(refusal || (side ? PAIRING_CLOSE.taken : PAIRING_CLOSE.protocol));
      return;
    }
    if (frame.type === 'host' && this.token !== undefined && frame.token !== this.token) {
      events.closed(PAIRING_CLOSE.unauthorized);
      return;
    }
    slot.seats[side] = { events, closed: false };
    seat(side);
    if (slot.seats.host && slot.seats.guest) {
      slot.seats.host.events.text(JSON.stringify({ type: 'peer' }));
    }
    const other: Side = side === 'host' ? 'guest' : 'host';
    for (const data of slot.waiting[other].splice(0)) {
      this.deliver(slot, side, data);
    }
  }

  private forward(slot: Slot, from: Side, data: string): void {
    const index = this.sent[from].push(data) - 1;
    for (const frame of this.tamper ? this.tamper(from, data, index) : [data]) {
      const size = Buffer.from(frame, 'base64url').length;
      slot.counts[from] += 1;
      slot.counts.bytes += size;
      const over =
        size > RELAY_LIMITS.frameBytes ||
        slot.counts[from] > RELAY_LIMITS.framesPerDirection ||
        slot.counts.bytes > RELAY_LIMITS.totalBytes;
      if (over) {
        this.end(slot, 'tooLarge');
        return;
      }
      const to: Side = from === 'host' ? 'guest' : 'host';
      if (slot.seats[to]) {
        this.deliver(slot, to, frame);
      } else {
        slot.waiting[from].push(frame);
      }
    }
  }

  private deliver(slot: Slot, to: Side, data: string): void {
    slot.seats[to]?.events.text(JSON.stringify({ type: 'data', data }));
  }

  private leave(slot: Slot | undefined, side: Side | undefined, events: RelaySocketEvents) {
    if (!slot || side === undefined || slot.seats[side]?.closed) {
      return;
    }
    (slot.seats[side] as Seat).closed = true;
    events.closed(1000);
    this.end(slot, 'peerLeft', side);
  }

  /** Sends `end` to each side still connected, except `except`, then closes it. */
  private end(slot: Slot, reason: PairingEnd, except?: Side): void {
    if (slot.ended) {
      return;
    }
    slot.ended = true;
    for (const side of ['host', 'guest'] as const) {
      const seat = slot.seats[side];
      if (seat && !seat.closed && side !== except) {
        seat.closed = true;
        seat.events.text(JSON.stringify({ type: 'end', reason }));
        seat.events.closed(1000);
      }
    }
  }
}
