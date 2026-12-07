// A voice room that never leaves the window, for the voice view check (VoiceViewCheck.tsx):
// it connects at once, and shows every video as the same still, drawn on a canvas, so a
// screenshot of the voice view is the same on every run. Never used for a real session.

import type { RoomEvents, VoiceRoom } from '../voice/room';

/** Fixed colours of the stills: content, not chrome, so they do not follow the theme. */
const STILLS: readonly (readonly [string, string])[] = [
  ['#1d3557', '#e76f51'],
  ['#2a9d8f', '#264653'],
  ['#6d597a', '#eaac8b'],
  ['#3a5a40', '#dad7cd'],
];

/** The size of a picture shared or filmed. */
export interface Shape {
  readonly width: number;
  readonly height: number;
}

const HD: Shape = { width: 1280, height: 720 };

/**
 * A still picture of `shape` as a video track: a backdrop, a band and a disc, placed as on
 * a 1280×720 one and scaled with the picture, redrawn to keep it live.
 */
function still(seed: number, shape: Shape): { stream: MediaStream; stop: () => void } {
  const canvas = document.createElement('canvas');
  const { width, height } = shape;
  canvas.width = width;
  canvas.height = height;
  const [back, fore] = STILLS[seed % STILLS.length] ?? ['#000000', '#ffffff'];
  const x = width / HD.width;
  const y = height / HD.height;
  const draw = () => {
    const context = canvas.getContext('2d');
    if (!context) {
      return;
    }
    context.fillStyle = back;
    context.fillRect(0, 0, width, height);
    context.fillStyle = fore;
    context.fillRect(0, 520 * y, width, 80 * y);
    context.beginPath();
    context.arc((320 + seed * 160) * x, 300 * y, 140 * Math.min(x, y), 0, Math.PI * 2);
    context.fill();
  };
  draw();
  const timer = window.setInterval(draw, 100);
  const stream = canvas.captureStream(10);
  return {
    stream,
    stop: () => {
      window.clearInterval(timer);
      for (const track of stream.getTracks()) {
        track.stop();
      }
    },
  };
}

/** Shows a still of `shape` in `video`; returns how to stop. */
function show(video: HTMLVideoElement, seed: number, shape: Shape = HD): () => void {
  const { stream, stop } = still(seed, shape);
  video.srcObject = stream;
  return () => {
    video.srcObject = null;
    stop();
  };
}

/** Steady statistics: 8 Mbps of Full HD at 60 fps, nothing lost. */
class SteadyStats {
  private at = 0;

  report(keys: readonly string[]): ReadonlyMap<string, Iterable<unknown>> {
    this.at += 2000;
    const entry = {
      type: 'inbound-rtp',
      kind: 'video',
      timestamp: this.at,
      bytesReceived: this.at * 1000,
      packetsReceived: this.at,
      packetsLost: 0,
      frameWidth: 1920,
      frameHeight: 1080,
      framesPerSecond: 60,
    };
    return new Map(keys.map((key) => [key, [entry]]));
  }
}

/** The share's video as sent: Full HD, by the graphics card or, `software`, the processor. */
function shareReport(software: boolean): Iterable<unknown> {
  const encoder = software
    ? { encoderImplementation: 'OpenH264', powerEfficientEncoder: false }
    : {
        encoderImplementation: 'MediaFoundationVideoEncodeAccelerator',
        powerEfficientEncoder: true,
      };
  return [{ type: 'outbound-rtp', kind: 'video', qualityLimitationReason: 'none', ...encoder }];
}

export class DemoRoom implements VoiceRoom {
  private readonly shown = new Set<string>();
  private readonly steady = new SteadyStats();
  /** The member's own share is encoded on the processor, for the note that says so. */
  softwareShare = false;
  /** The shape of each video that is not 1280×720, by `<kind>:<identity>`. */
  shapes: ReadonlyMap<string, Shape> = new Map();

  constructor(readonly events: RoomEvents) {}

  connect = () => Promise.resolve();
  disconnect = () => Promise.resolve();
  setMicrophone = () => Promise.resolve();
  switchDevice = () => Promise.resolve();
  setVolume = () => undefined;
  setStreamVolume = () => undefined;
  setDeafened = () => undefined;
  stats = () => Promise.resolve({});
  setScreenShare = () => Promise.resolve();
  setShareBitrate = () => Promise.resolve();
  shareStats = () => Promise.resolve(shareReport(this.softwareShare));
  setShareSound = () => Promise.resolve();
  /** A still as the share's picture, made once, for a watch link to publish a copy of. */
  private sharePicture: MediaStreamTrack | undefined;
  shareTracks = () => {
    this.sharePicture ??= still(3, HD).stream.getVideoTracks()[0];
    return { video: this.sharePicture };
  };
  setCamera = () => Promise.resolve();
  previewCamera = (video: HTMLVideoElement) => show(video, 0);
  previewShare = (video: HTMLVideoElement) => show(video, 3);

  watchVideo = (identity: string, kind: string, video: HTMLVideoElement) => {
    const key = `${kind}:${identity}`;
    this.shown.add(key);
    const stop = show(video, Number(identity), this.shapes.get(key));
    return () => {
      this.shown.delete(key);
      stop();
    };
  };

  videoStats = () => Promise.resolve(this.steady.report([...this.shown]));
  identity = () => '1';
  sendData = () => Promise.resolve();
}
