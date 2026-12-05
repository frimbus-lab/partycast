// Test doubles for the camera under LiveKit (livekit-camera.ts): cameras' tracks, LiveKit's
// published track, background blur that a test makes ready or fail, and the ports that
// open, publish and blur, recording what LiveKit is sending at every moment.

import { vi } from 'vitest';

import { BlurUnavailable, type BlurWatch, type CameraBlur } from '../voice/blur/blur';
import type { CameraPorts, CameraTrack } from '../voice/livekit-camera';

/** A camera's `MediaStreamTrack`, or blur's: live until stopped, or ended by the system. */
export class FakeMediaTrack extends EventTarget {
  readyState: MediaStreamTrackState = 'live';
  enabled = true;
  /** `true` for a blur's track, whose frames were all blurred. */
  constructor(readonly blurred = false) {
    super();
  }
  readonly stop = vi.fn(() => {
    this.readyState = 'ended';
  });
  /** The system ends it, as unplugging the camera does. */
  end(): void {
    this.readyState = 'ended';
    this.dispatchEvent(new Event('ended'));
  }
}

/** What LiveKit publishes, and a check run each time it is handed media. */
export interface Publications {
  readonly sending: Set<FakeTrack>;
  handed(): void;
}

/** LiveKit's published track around a camera's media. */
export class FakeTrack implements CameraTrack {
  readonly attach = vi.fn();
  readonly detach = vi.fn();
  constructor(
    public mediaStreamTrack: MediaStreamTrack,
    private readonly publications: Publications = { sending: new Set(), handed: () => undefined },
  ) {}
  readonly replaceTrack = vi.fn((media: MediaStreamTrack) => {
    this.mediaStreamTrack = media;
    this.publications.handed();
    return Promise.resolve();
  });
  readonly stop = vi.fn(() => this.mediaStreamTrack.stop());
  /** What LiveKit sends of it now: its media while published. */
  get sent(): FakeMediaTrack | undefined {
    const published = this.publications.sending.has(this);
    return published ? (this.mediaStreamTrack as unknown as FakeMediaTrack) : undefined;
  }
}

/** One start of the blur: a test makes it ready or fail, and may break it later. */
export interface BlurStart {
  readonly camera: FakeMediaTrack;
  readonly watch: BlurWatch;
  readonly output: FakeMediaTrack;
  ready(): void;
  fail(): void;
}

/** Background blur whose starts wait until a test settles them. */
export class FakeBlur {
  readonly starts: BlurStart[] = [];

  readonly blur = vi.fn<CameraBlur>((camera, watch) => {
    const output = new FakeMediaTrack(true);
    return new Promise((resolve, reject) => {
      this.starts.push({
        camera: camera as unknown as FakeMediaTrack,
        watch,
        output,
        ready: () => resolve({ track: output as unknown as MediaStreamTrack, stop: output.stop }),
        fail: () => reject(new BlurUnavailable('The segmenter did not load')),
      });
    });
  });

  /** Starts not yet settled are settled once; this one is the oldest still waiting. */
  pending(): BlurStart | undefined {
    return this.starts.find((start) => !this.settled.has(start));
  }

  settle(start: BlurStart, how: 'ready' | 'fail'): void {
    this.settled.add(start);
    start[how]();
  }

  private readonly settled = new Set<BlurStart>();
}

/** Ports over fakes: the cameras opened, what LiveKit publishes, and a check at each hand-over. */
export function fakeCameraPorts(handed: () => void = () => undefined) {
  const opened: FakeMediaTrack[] = [];
  const sending = new Set<FakeTrack>();
  const publications = { sending, handed };
  const blur = new FakeBlur();
  const ports = {
    getUserMedia: vi.fn<CameraPorts<FakeTrack>['getUserMedia']>(() => {
      const media = new FakeMediaTrack();
      opened.push(media);
      return Promise.resolve({ getVideoTracks: () => [media] } as unknown as MediaStream);
    }),
    publishTrack: vi.fn<CameraPorts<FakeTrack>['publishTrack']>((media) => {
      const track = new FakeTrack(media, publications);
      sending.add(track);
      handed();
      return Promise.resolve({ videoTrack: track });
    }),
    unpublishTrack: vi.fn<CameraPorts<FakeTrack>['unpublishTrack']>((track) => {
      sending.delete(track);
      return Promise.resolve();
    }),
    blur: blur.blur,
  };
  /** The media LiveKit sends now. */
  const sent = () => [...sending].flatMap((track) => (track.sent ? [track.sent] : []));
  return { ports, opened, blur, sent };
}

/** A raw camera frame would reach those watching: a raw track live and enabled is sent. */
export const sendsRaw = (sent: readonly FakeMediaTrack[]) =>
  sent.some((media) => !media.blurred && media.readyState === 'live' && media.enabled);
