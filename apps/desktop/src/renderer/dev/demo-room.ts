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

/** A still picture as a video track: a backdrop, a band and a disc, redrawn to keep it live. */
function still(seed: number): { stream: MediaStream; stop: () => void } {
  const canvas = document.createElement('canvas');
  canvas.width = 1280;
  canvas.height = 720;
  const [back, fore] = STILLS[seed % STILLS.length] ?? ['#000000', '#ffffff'];
  const draw = () => {
    const context = canvas.getContext('2d');
    if (!context) {
      return;
    }
    context.fillStyle = back;
    context.fillRect(0, 0, 1280, 720);
    context.fillStyle = fore;
    context.fillRect(0, 520, 1280, 80);
    context.beginPath();
    context.arc(320 + seed * 160, 300, 140, 0, Math.PI * 2);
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

/** Shows a still in `video`; returns how to stop. */
function show(video: HTMLVideoElement, seed: number): () => void {
  const { stream, stop } = still(seed);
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

export class DemoRoom implements VoiceRoom {
  private readonly shown = new Set<string>();
  private readonly steady = new SteadyStats();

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
  setShareSound = () => Promise.resolve();
  setCamera = () => Promise.resolve();
  previewCamera = (video: HTMLVideoElement) => show(video, 0);
  previewShare = (video: HTMLVideoElement) => show(video, 3);

  watchVideo = (identity: string, kind: string, video: HTMLVideoElement) => {
    const key = `${kind}:${identity}`;
    this.shown.add(key);
    const stop = show(video, Number(identity));
    return () => {
      this.shown.delete(key);
      stop();
    };
  };

  videoStats = () => Promise.resolve(this.steady.report([...this.shown]));
  identity = () => '1';
  sendData = () => Promise.resolve();
}
