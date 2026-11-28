// The member's camera over livekit-client (media policy, ADR 0008): captured here, at up
// to 720p and 30 frames a second, and published as the member's own track, simulcast in
// three layers (720p, 360p and 180p). Off unpublishes and stops it, so the device and the
// system's camera light go off; LiveKit never restarts it by itself, after a reconnect or
// on another camera. Switching while on replaces the device under the same publication,
// so those watching keep watching. Calls run one at a time, and a call overtaken by a
// later one stops whatever it opened, so at most one camera stays open.

import { Track, type TrackPublishOptions, VideoPresets } from 'livekit-client';

import { SYSTEM_DEFAULT } from './devices';
import type { RoomEvents, VoiceRoom } from './room';

const PUBLISH: TrackPublishOptions = {
  source: Track.Source.Camera,
  simulcast: true,
  videoEncoding: VideoPresets.h720.encoding,
  videoSimulcastLayers: [VideoPresets.h180, VideoPresets.h360],
};

/** The camera to capture: the system's, or that device only; never above 720p30. */
export function cameraConstraints(deviceId: string): MediaTrackConstraints {
  return {
    width: { ideal: 1280, max: 1280 },
    height: { ideal: 720, max: 720 },
    frameRate: { ideal: 30, max: 30 },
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
}

export class LiveKitCamera<T extends CameraTrack> {
  private track: T | undefined;
  /** The elements showing the member's own camera. */
  private readonly previews = new Set<HTMLVideoElement>();
  private queue: Promise<void> = Promise.resolve();
  /** Each call is a new generation; an older call's steps stop what they opened. */
  private generation = 0;

  constructor(
    private readonly ports: CameraPorts<T>,
    private readonly events: Pick<RoomEvents, 'cameraLost'>,
  ) {}

  port(): Pick<VoiceRoom, 'setCamera' | 'previewCamera'> {
    return {
      setCamera: (deviceId) => this.set(deviceId),
      previewCamera: (video) => this.preview(video),
    };
  }

  /** Turns the camera on with `deviceId`, after the calls before it, or off with `undefined`. */
  set(deviceId: string | undefined): Promise<void> {
    const generation = ++this.generation;
    const run = this.queue.then(() => this.apply(deviceId, generation));
    this.queue = run.catch(() => undefined);
    return run;
  }

  /** One call's work; one overtaken before it starts leaves the end state to the later one. */
  private async apply(deviceId: string | undefined, generation: number): Promise<void> {
    if (generation !== this.generation) {
      return;
    }
    if (deviceId === undefined) {
      await this.close();
      return;
    }
    const media = await this.capture(deviceId);
    if (generation !== this.generation) {
      media.stop();
      return;
    }
    if (this.track) {
      await this.replace(this.track, media);
      return;
    }
    const track = await this.publish(media);
    if (generation !== this.generation) {
      await this.unpublish(track);
      return;
    }
    this.track = track;
    for (const video of this.previews) {
      track.attach(video);
    }
    this.endedMeanwhile(media);
  }

  private async capture(deviceId: string): Promise<MediaStreamTrack> {
    const stream = await this.ports.getUserMedia({
      audio: false,
      video: cameraConstraints(deviceId),
    });
    const [media] = stream.getVideoTracks();
    if (!media) {
      throw new Error('The camera gave no video');
    }
    media.addEventListener('ended', () => this.lost(media));
    return media;
  }

  private async publish(media: MediaStreamTrack): Promise<T> {
    try {
      const { videoTrack } = await this.ports.publishTrack(media, PUBLISH);
      if (!videoTrack) {
        throw new Error('The camera was not published as video');
      }
      return videoTrack;
    } catch (error) {
      media.stop();
      throw error;
    }
  }

  /** Moves the published camera to `media`, then stops the device it had. */
  private async replace(track: T, media: MediaStreamTrack): Promise<void> {
    const before = track.mediaStreamTrack;
    try {
      await track.replaceTrack(media, { userProvidedTrack: true });
    } catch (error) {
      media.stop();
      throw error;
    }
    before.stop();
    this.endedMeanwhile(media);
  }

  /** A camera unplugged before it was published or switched to is lost all the same. */
  private endedMeanwhile(media: MediaStreamTrack): void {
    if (media.readyState === 'ended') {
      this.lost(media);
    }
  }

  private preview(video: HTMLVideoElement): () => void {
    this.previews.add(video);
    this.track?.attach(video);
    return () => {
      this.previews.delete(video);
      this.track?.detach(video);
    };
  }

  private async close(): Promise<void> {
    const track = this.track;
    this.track = undefined;
    if (track) {
      for (const video of this.previews) {
        track.detach(video);
      }
      await this.unpublish(track);
    }
  }

  /** Stops the camera first, so the device goes off even if unpublishing fails. */
  private async unpublish(track: T): Promise<void> {
    track.stop();
    await this.ports.unpublishTrack(track, true).catch((error: unknown) => {
      console.error('Could not unpublish the camera', error);
    });
  }

  /** The camera stopped by itself: unplugged, or taken by the system. */
  private lost(media: MediaStreamTrack): void {
    if (this.track?.mediaStreamTrack === media) {
      void this.set(undefined);
      this.events.cameraLost();
    }
  }
}
