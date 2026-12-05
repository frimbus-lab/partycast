// The member's camera over livekit-client (media policy, ADR 0008): captured here, at up
// to 720p and 30 frames a second, and published as the member's own track, simulcast in
// three layers (720p, 360p and 180p). Off unpublishes and stops it, so the device and the
// system's camera light go off; LiveKit never restarts it by itself, after a reconnect or
// on another camera. Switching while on replaces the device under the same publication,
// so those watching keep watching. Calls run one at a time, and a call overtaken by a
// later one stops whatever it opened, so at most one camera stays open.
//
// With blur on (ADR 0037) the camera is captured at 360p24, and LiveKit is handed only the
// blur's track, once its first blurred frame is out. Turning blur on disables at once
// every raw track LiveKit was handed, before anything is awaited, so it sends black until
// the blurred track replaces it. A blur that cannot start, or stops, takes the camera off.

import { Track, type TrackPublishOptions, VideoPresets } from 'livekit-client';

import {
  BLUR_FRAME_RATE,
  BLUR_HEIGHT,
  BLUR_WIDTH,
  type BlurredTrack,
  type CameraBlur,
} from './blur/blur';
import { SYSTEM_DEFAULT } from './devices';
import type { RoomEvents, VoiceRoom } from './room';

const PUBLISH: TrackPublishOptions = {
  source: Track.Source.Camera,
  simulcast: true,
  videoEncoding: VideoPresets.h720.encoding,
  videoSimulcastLayers: [VideoPresets.h180, VideoPresets.h360],
};

/** A blurred camera is 360p, so it is sent in two layers. */
const PUBLISH_BLURRED: TrackPublishOptions = {
  ...PUBLISH,
  videoEncoding: VideoPresets.h360.encoding,
  videoSimulcastLayers: [VideoPresets.h180],
};

/** The camera to capture: the system's, or that device only; never above 720p30. */
export function cameraConstraints(deviceId: string, blur = false): MediaTrackConstraints {
  const [width, height, rate] = blur ? [BLUR_WIDTH, BLUR_HEIGHT, BLUR_FRAME_RATE] : [1280, 720, 30];
  return {
    width: { ideal: width, max: width },
    height: { ideal: height, max: height },
    frameRate: { ideal: rate, max: rate },
    ...(deviceId === SYSTEM_DEFAULT ? {} : { deviceId: { exact: deviceId } }),
  };
}

/** A published camera track, as LiveKit's `LocalVideoTrack` offers it. */
export interface CameraTrack {
  readonly mediaStreamTrack: MediaStreamTrack;
  attach(element: HTMLMediaElement): unknown;
  detach(element: HTMLMediaElement): unknown;
  /** Sends another device's media under the same publication. */
  replaceTrack(track: MediaStreamTrack, options: { userProvidedTrack: boolean }): Promise<unknown>;
  stop(): void;
}

/** What the camera needs of LiveKit's local participant, and of the browser. */
export interface CameraPorts<T extends CameraTrack> {
  publishTrack(
    track: MediaStreamTrack,
    options: TrackPublishOptions,
  ): Promise<{ readonly videoTrack?: T | undefined }>;
  unpublishTrack(track: T, stopOnUnpublish: boolean): Promise<unknown>;
  getUserMedia(constraints: MediaStreamConstraints): Promise<MediaStream>;
  /** Background blur (blur/worker-blur.ts). */
  blur: CameraBlur;
}

/** What one call sends: the camera's own track, or the blur of it. */
interface Output {
  /** The camera's own track, which ending means the camera went away. */
  readonly source: MediaStreamTrack;
  blurred?: BlurredTrack;
  /** The blur stopped working, perhaps before this was published. */
  failed: boolean;
}

/** What LiveKit is handed of an output. */
const mediaOf = (output: Output) => output.blurred?.track ?? output.source;

type CameraEvents = Pick<RoomEvents, 'cameraLost' | 'blurFailed' | 'blurSlow'>;

export class LiveKitCamera<T extends CameraTrack> {
  private live: { readonly track: T; output: Output } | undefined;
  /** Raw camera tracks LiveKit was handed and that still run: none may send while blur is on. */
  private readonly exposed = new Set<MediaStreamTrack>();
  /** Whether the latest call asked for blur. */
  private blur = false;
  /** The elements showing the member's own camera. */
  private readonly previews = new Set<HTMLVideoElement>();
  private queue: Promise<void> = Promise.resolve();
  /** Each call is a new generation; an older call's steps stop what they opened. */
  private generation = 0;

  constructor(
    private readonly ports: CameraPorts<T>,
    private readonly events: CameraEvents,
  ) {}

  port(): Pick<VoiceRoom, 'setCamera' | 'previewCamera'> {
    return {
      setCamera: (deviceId, blur) => this.set(deviceId, blur),
      previewCamera: (video) => this.preview(video),
    };
  }

  /**
   * Turns the camera on with `deviceId`, blurred or not, after the calls before it, or off
   * with `undefined`. Blur on silences every raw track already published, at once.
   */
  set(deviceId: string | undefined, blur = false): Promise<void> {
    this.blur = deviceId !== undefined && blur;
    if (this.blur) {
      for (const media of this.exposed) {
        media.enabled = false;
      }
    }
    const generation = ++this.generation;
    const run = this.queue.then(() => this.apply(deviceId, blur, generation));
    this.queue = run.catch(() => undefined);
    return run;
  }

  /** One call's work; one overtaken before it starts leaves the end state to the later one. */
  private async apply(deviceId: string | undefined, blur: boolean, generation: number) {
    if (generation !== this.generation) {
      return;
    }
    if (deviceId === undefined) {
      await this.close();
      return;
    }
    const source = await this.capture(deviceId, blur);
    if (generation !== this.generation) {
      source.stop();
      return;
    }
    const output = blur ? await this.blurOf(source) : { source, failed: false };
    if (generation !== this.generation) {
      this.release(output);
      return;
    }
    await this.send(output, generation);
  }

  /** Publishes `output`, or moves the publication to it. */
  private async send(output: Output, generation: number): Promise<void> {
    if (this.live) {
      await this.replace(this.live, output);
      return;
    }
    const track = await this.publish(output);
    if (generation !== this.generation) {
      await this.unpublish(track, output);
      return;
    }
    this.live = { track, output };
    for (const video of this.previews) {
      track.attach(video);
    }
    this.endedMeanwhile(output);
  }

  private async capture(deviceId: string, blur: boolean): Promise<MediaStreamTrack> {
    const stream = await this.ports.getUserMedia({
      audio: false,
      video: cameraConstraints(deviceId, blur),
    });
    const [media] = stream.getVideoTracks();
    if (!media) {
      throw new Error('The camera gave no video');
    }
    media.addEventListener('ended', () => this.lost(media));
    return media;
  }

  /** Blurs `source`; a blur that cannot start stops the camera and rejects. */
  private async blurOf(source: MediaStreamTrack): Promise<Output> {
    const output: Output = { source, failed: false };
    const watch = {
      failed: () => {
        output.failed = true;
        this.broke(output);
      },
      slow: (slow: boolean) => {
        if (this.live?.output === output) {
          this.events.blurSlow(slow);
        }
      },
    };
    try {
      output.blurred = await this.ports.blur(source, watch);
      return output;
    } catch (error) {
      source.stop();
      throw error;
    }
  }

  /**
   * What LiveKit is handed of `output`, tracking a raw one. Only the latest call gets here
   * (`apply` checks just before, with nothing awaited since), so a raw one is never handed
   * while blur is asked for; a later call asking for it silences it (`set`).
   */
  private hand(output: Output): MediaStreamTrack {
    if (!output.blurred) {
      this.exposed.add(output.source);
    }
    return mediaOf(output);
  }

  private async publish(output: Output): Promise<T> {
    const options = output.blurred ? PUBLISH_BLURRED : PUBLISH;
    try {
      const { videoTrack } = await this.ports.publishTrack(this.hand(output), options);
      if (!videoTrack) {
        throw new Error('The camera was not published as video');
      }
      return videoTrack;
    } catch (error) {
      this.release(output);
      throw error;
    }
  }

  /**
   * Moves the published camera to `output`, then stops what it had. The publication keeps
   * the layers it was published with: a 360p blur sent in 720p's keeps their scaling.
   */
  private async replace(live: { readonly track: T; output: Output }, output: Output) {
    const before = live.output;
    try {
      await live.track.replaceTrack(this.hand(output), { userProvidedTrack: true });
    } catch (error) {
      this.release(output);
      throw error;
    }
    live.output = output;
    this.release(before);
    this.endedMeanwhile(output);
  }

  /** A camera unplugged, or a blur broken, before it was published is lost all the same. */
  private endedMeanwhile(output: Output): void {
    if (output.source.readyState === 'ended') {
      this.lost(output.source);
    } else if (output.failed) {
      this.broke(output);
    }
  }

  private preview(video: HTMLVideoElement): () => void {
    this.previews.add(video);
    this.live?.track.attach(video);
    return () => {
      this.previews.delete(video);
      this.live?.track.detach(video);
    };
  }

  private async close(): Promise<void> {
    const live = this.live;
    this.live = undefined;
    if (live) {
      for (const video of this.previews) {
        live.track.detach(video);
      }
      await this.unpublish(live.track, live.output);
    }
  }

  /** Stops the camera first, so the device goes off even if unpublishing fails. */
  private async unpublish(track: T, output: Output): Promise<void> {
    track.stop();
    this.release(output);
    await this.ports.unpublishTrack(track, true).catch((error: unknown) => {
      console.error('Could not unpublish the camera', error);
    });
  }

  /** Stops an output: its blur, then the camera under it. */
  private release(output: Output): void {
    output.blurred?.stop();
    output.source.stop();
    this.exposed.delete(output.source);
  }

  /** The camera stopped by itself: unplugged, or taken by the system. */
  private lost(media: MediaStreamTrack): void {
    if (this.live?.output.source === media) {
      void this.set(undefined);
      this.events.cameraLost();
    }
  }

  /** The blur of the published camera stopped working: the camera goes off. */
  private broke(output: Output): void {
    if (this.live?.output === output) {
      void this.set(undefined);
      this.events.blurFailed();
    }
  }
}
