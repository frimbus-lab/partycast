// The voice statistics of the network panel, from WebRTC's stats reports: the round trip
// of the active candidate pair, sending or receiving, so it shows while muted too; how
// much of the audio sent the server reports lost; and the jitter, and the loss since the
// last measurement, of the audio received from everyone heard.

import type { VoiceStats } from './room';

/** One entry of an `RTCStatsReport`: only the fields read here. */
export interface StatsEntry {
  readonly type: string;
  readonly id?: string;
  readonly kind?: string;
  readonly state?: string;
  readonly nominated?: boolean;
  /** Seconds. */
  readonly currentRoundTripTime?: number;
  readonly fractionLost?: number;
  readonly packetsLost?: number;
  readonly packetsReceived?: number;
  /** Seconds. */
  readonly jitter?: number;
}

interface PacketCounts {
  readonly lost: number;
  readonly received: number;
}

/** The entries of a stats report that are objects, read as `T`; only present fields are used. */
export const entries = <T extends StatsEntry = StatsEntry>(report: Iterable<unknown>): T[] =>
  [...report].filter((entry): entry is T => typeof entry === 'object' && entry !== null);

/** The candidate pair the connection uses now. */
export const isActivePair = (entry: StatsEntry) =>
  entry.type === 'candidate-pair' && entry.nominated === true && entry.state === 'succeeded';

/** Measures one voice session, remembering each received stream's packets between calls. */
export class VoiceMeter {
  private counts = new Map<string, PacketCounts>();

  /**
   * The stats of the microphone track sent (`sent`, empty while muted) and of each audio
   * track received (`received`). Missing figures stay absent.
   */
  measure(sent: Iterable<unknown>, received: readonly Iterable<unknown>[]): VoiceStats {
    const outgoing = entries(sent);
    const heard = received.flatMap(entries);
    const pair = [...outgoing, ...heard].find(isActivePair);
    const remote = outgoing.find((entry) => entry.type === 'remote-inbound-rtp');
    const incoming = heard.filter((entry) => entry.type === 'inbound-rtp');
    const jitters = incoming.flatMap((entry) => entry.jitter ?? []);
    const loss = this.recentLoss(incoming);
    return {
      ...milliseconds('roundTrip', pair?.currentRoundTripTime),
      ...milliseconds('jitter', jitters.length > 0 ? Math.max(...jitters) : undefined),
      ...(remote?.fractionLost === undefined ? {} : { sentLoss: remote.fractionLost }),
      ...(loss === undefined ? {} : { receivedLoss: loss }),
    };
  }

  /** The share of packets lost since the last measurement, across the streams received. */
  private recentLoss(incoming: readonly StatsEntry[]): number | undefined {
    const counts = new Map<string, PacketCounts>();
    let lost = 0;
    let total = 0;
    for (const [index, entry] of incoming.entries()) {
      const now = { lost: entry.packetsLost ?? 0, received: entry.packetsReceived ?? 0 };
      const before = entry.id === undefined ? undefined : this.counts.get(entry.id);
      const newLost = Math.max(0, now.lost - (before?.lost ?? 0));
      lost += newLost;
      total += newLost + Math.max(0, now.received - (before?.received ?? 0));
      counts.set(entry.id ?? `#${index}`, now);
    }
    this.counts = counts;
    return total > 0 ? lost / total : undefined;
  }
}

function milliseconds<K extends string>(key: K, seconds: number | undefined) {
  return seconds === undefined ? {} : ({ [key]: seconds * 1000 } as Record<K, number>);
}
