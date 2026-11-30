// The statistics of the videos watched, from WebRTC's stats reports of each one received:
// its bitrate since the last measurement, size, frame rate and loss, rated at a glance;
// and the downlink they add up to, against the browser's estimate of what the connection
// takes, where it gives one. The voice view warns, and never acts, on a strained downlink
// (ADR 0018).

import { entries, isActivePair, type StatsEntry } from './stats';

/** How a video is arriving: `measuring` until two measurements are in. */
export type StreamLevel = 'measuring' | 'good' | 'fair' | 'poor';

export interface VideoStats {
  readonly level: StreamLevel;
  /** Bits per second since the last measurement. */
  readonly bitrate?: number;
  readonly width?: number;
  readonly height?: number;
  readonly frameRate?: number;
  /** Share of the packets lost since the last measurement, 0 to 1. */
  readonly loss?: number;
}

export interface Downlink {
  /** Bits per second, every video watched together. */
  readonly bitrate: number;
  /** The browser's estimate of what the connection takes, in bits per second, if it gives one. */
  readonly available?: number;
  /** Share of the packets lost, every video together, 0 to 1. */
  readonly loss?: number;
}

export interface StreamStats {
  readonly videos: ReadonlyMap<string, VideoStats>;
  readonly downlink: Downlink;
}

export const NO_STREAM_STATS: StreamStats = { videos: new Map(), downlink: { bitrate: 0 } };

/** Loss above which a video is fair, and poor. */
const FAIR_LOSS = 0.01;
const POOR_LOSS = 0.05;
/** The downlink is strained past this share of the estimate, or this much loss. */
const HEADROOM = 0.85;
const STRAINED_LOSS = 0.02;

/** One entry of a video's stats report: only the fields read here. */
interface VideoEntry extends StatsEntry {
  /** Milliseconds. */
  readonly timestamp?: number;
  readonly bytesReceived?: number;
  readonly framesPerSecond?: number;
  readonly frameWidth?: number;
  readonly frameHeight?: number;
  readonly availableIncomingBitrate?: number;
}

interface Sample {
  readonly at: number;
  readonly bytes: number;
  readonly lost: number;
  readonly received: number;
}

/** Measures the videos of one voice session, remembering each one's last sample. */
export class StreamMeter {
  private samples = new Map<string, Sample>();

  /** The statistics of each video by key, from its stats report, and the downlink. */
  measure(reports: ReadonlyMap<string, Iterable<unknown>>): StreamStats {
    const samples = new Map<string, Sample>();
    const videos = new Map<string, VideoStats>();
    const deltas: { bits: number; lost: number; packets: number }[] = [];
    let available: number | undefined;
    for (const [key, report] of reports) {
      const found = entries<VideoEntry>(report);
      const inbound = found.find((entry) => entry.type === 'inbound-rtp' && entry.kind === 'video');
      available ??= found.find(isActivePair)?.availableIncomingBitrate;
      if (!inbound) {
        videos.set(key, { level: 'measuring' });
        continue;
      }
      const sample = sampleOf(inbound);
      const delta = deltaOf(this.samples.get(key), sample);
      samples.set(key, sample);
      videos.set(key, videoStats(inbound, delta));
      if (delta) {
        deltas.push(delta);
      }
    }
    this.samples = samples;
    return { videos, downlink: downlinkOf(deltas, available) };
  }
}

function sampleOf(entry: VideoEntry): Sample {
  return {
    at: entry.timestamp ?? 0,
    bytes: entry.bytesReceived ?? 0,
    lost: entry.packetsLost ?? 0,
    received: entry.packetsReceived ?? 0,
  };
}

/** What arrived between two samples, as bits per second and packets; none without both. */
function deltaOf(before: Sample | undefined, now: Sample) {
  const seconds = before ? (now.at - before.at) / 1000 : 0;
  if (!before || seconds <= 0) {
    return undefined;
  }
  const lost = Math.max(0, now.lost - before.lost);
  const packets = lost + Math.max(0, now.received - before.received);
  return { bits: (Math.max(0, now.bytes - before.bytes) * 8) / seconds, lost, packets };
}

function videoStats(entry: VideoEntry, delta: ReturnType<typeof deltaOf>): VideoStats {
  const loss = delta && delta.packets > 0 ? delta.lost / delta.packets : undefined;
  return {
    level: delta ? levelOf(loss ?? 0) : 'measuring',
    ...(delta ? { bitrate: delta.bits } : {}),
    ...(loss === undefined ? {} : { loss }),
    ...(entry.frameWidth === undefined ? {} : { width: entry.frameWidth }),
    ...(entry.frameHeight === undefined ? {} : { height: entry.frameHeight }),
    ...(entry.framesPerSecond === undefined ? {} : { frameRate: entry.framesPerSecond }),
  };
}

/**
 * Rated by loss alone: a screen share that does not change sends few frames, so a low
 * frame rate says nothing about the connection.
 */
function levelOf(loss: number): StreamLevel {
  if (loss > POOR_LOSS) {
    return 'poor';
  }
  return loss > FAIR_LOSS ? 'fair' : 'good';
}

function downlinkOf(
  deltas: readonly { bits: number; lost: number; packets: number }[],
  available: number | undefined,
): Downlink {
  const sum = (pick: (delta: (typeof deltas)[number]) => number) =>
    deltas.reduce((total, delta) => total + pick(delta), 0);
  const packets = sum((delta) => delta.packets);
  return {
    bitrate: sum((delta) => delta.bits),
    ...(available === undefined ? {} : { available }),
    ...(packets > 0 ? { loss: sum((delta) => delta.lost) / packets } : {}),
  };
}

/**
 * Whether watching `count` videos looks like more than the connection sustains: past the
 * browser's estimate, with some headroom, or losing packets. Only with two or more, since
 * the warning is about choosing fewer.
 */
export function strained(downlink: Downlink, count: number): boolean {
  if (count < 2) {
    return false;
  }
  const { bitrate, available, loss } = downlink;
  const pastEstimate = available !== undefined && bitrate > available * HEADROOM;
  return pastEstimate || (loss ?? 0) > STRAINED_LOSS;
}
