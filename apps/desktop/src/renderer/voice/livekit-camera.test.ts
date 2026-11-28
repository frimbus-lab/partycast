import { describe, expect, it, vi } from 'vitest';

import {
  type CameraPorts,
  type CameraTrack,
  cameraConstraints,
  LiveKitCamera,
} from './livekit-camera';

/** A camera's `MediaStreamTrack`: live until stopped, or ended by the system. */
class FakeMedia extends EventTarget {
  readyState: MediaStreamTrackState = 'live';
  readonly stop = vi.fn(() => {
    this.readyState = 'ended';
  });
  /** The system ends it, as unplugging the camera does. */
  end(): void {
    this.readyState = 'ended';
    this.dispatchEvent(new Event('ended'));
  }
}

/** LiveKit's published track around a camera's media. */
class FakeTrack implements CameraTrack {
  readonly attach = vi.fn();
  readonly detach = vi.fn();
  constructor(public mediaStreamTrack: MediaStreamTrack) {}
  readonly replaceTrack = vi.fn((media: MediaStreamTrack) => {
    this.mediaStreamTrack = media;
    return Promise.resolve();
  });
  readonly stop = vi.fn(() => this.mediaStreamTrack.stop());
}

/** A promise and the function that settles it, for a test to decide when. */
function deferred<T>() {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

function setup() {
  const opened: FakeMedia[] = [];
  const ports = {
    getUserMedia: vi.fn<CameraPorts<FakeTrack>['getUserMedia']>(() => {
      const media = new FakeMedia();
      opened.push(media);
      return Promise.resolve({ getVideoTracks: () => [media] } as unknown as MediaStream);
    }),
    publishTrack: vi.fn<CameraPorts<FakeTrack>['publishTrack']>((media) =>
      Promise.resolve({ videoTrack: new FakeTrack(media) }),
    ),
    unpublishTrack: vi.fn<CameraPorts<FakeTrack>['unpublishTrack']>(() => Promise.resolve()),
  };
  const events = { cameraLost: vi.fn() };
  const camera = new LiveKitCamera(ports, events).port();
  const live = () => opened.filter((media) => media.readyState === 'live');
  return { ports, events, camera, opened, live };
}

describe('LiveKitCamera', () => {
  it('captures at most 720p30, from the chosen camera or the system’s', () => {
    expect(cameraConstraints('default')).toEqual({
      width: { ideal: 1280, max: 1280 },
      height: { ideal: 720, max: 720 },
      frameRate: { ideal: 30, max: 30 },
    });
    expect(cameraConstraints('cam2')).toMatchObject({ deviceId: { exact: 'cam2' } });
  });

  it('publishes the camera simulcast, previews it, and stops it on off', async () => {
    const { ports, camera, live } = setup();
    const video = document.createElement('video');
    const stopPreview = camera.previewCamera(video);
    await camera.setCamera('cam1');
    expect(ports.publishTrack).toHaveBeenCalledWith(
      live()[0],
      expect.objectContaining({ source: 'camera', simulcast: true }),
    );
    const track = await ports.publishTrack.mock.results[0]?.value;
    expect(track.videoTrack.attach).toHaveBeenCalledWith(video);
    await camera.setCamera(undefined);
    expect(live()).toEqual([]);
    expect(ports.unpublishTrack).toHaveBeenCalledWith(track.videoTrack, true);
    stopPreview();
  });

  it('switches under the same publication, stopping the camera it had', async () => {
    const { ports, camera, opened, live } = setup();
    await camera.setCamera('cam1');
    await camera.setCamera('cam2');
    expect(ports.publishTrack).toHaveBeenCalledOnce();
    expect(ports.getUserMedia).toHaveBeenLastCalledWith({
      audio: false,
      video: cameraConstraints('cam2'),
    });
    expect(opened[0]?.readyState).toBe('ended');
    expect(live()).toEqual([opened[1]]);
  });

  it('opens one camera when the same switch is asked twice at once', async () => {
    const { ports, camera, live } = setup();
    await camera.setCamera('cam1');
    await Promise.all([camera.setCamera('cam2'), camera.setCamera('cam2')]);
    expect(live()).toHaveLength(1);
    await camera.setCamera(undefined);
    expect(live()).toEqual([]);
    expect(ports.publishTrack.mock.calls.length).toBe(ports.unpublishTrack.mock.calls.length);
  });

  it('keeps the camera it had when a switch cannot be sent', async () => {
    const { ports, camera, opened, live } = setup();
    await camera.setCamera('cam1');
    const published = await ports.publishTrack.mock.results[0]?.value;
    const track = published.videoTrack as FakeTrack;
    track.replaceTrack.mockRejectedValueOnce(new Error('not connected'));
    await expect(camera.setCamera('cam2')).rejects.toThrow('not connected');
    expect(live()).toEqual([opened[0]]);
  });

  it('stops a camera turned off while it opens, publishing nothing', async () => {
    const { ports, camera, opened } = setup();
    const media = new FakeMedia();
    const opening = deferred<MediaStream>();
    ports.getUserMedia.mockReturnValueOnce(opening.promise);
    const on = camera.setCamera('cam1');
    await vi.waitFor(() => expect(ports.getUserMedia).toHaveBeenCalled());
    const off = camera.setCamera(undefined);
    opening.resolve({ getVideoTracks: () => [media] } as unknown as MediaStream);
    await Promise.all([on, off]);
    expect(media.stop).toHaveBeenCalled();
    expect(ports.publishTrack).not.toHaveBeenCalled();
    // Turned off before it began, it opens nothing at all.
    await Promise.all([camera.setCamera('cam1'), camera.setCamera(undefined)]);
    expect(ports.getUserMedia).toHaveBeenCalledOnce();
    expect(opened).toEqual([]);
  });

  it('takes down a camera turned off while it publishes, never showing it', async () => {
    const { ports, camera, live } = setup();
    camera.previewCamera(document.createElement('video'));
    const publishing = deferred<{ videoTrack: FakeTrack }>();
    ports.publishTrack.mockReturnValueOnce(publishing.promise);
    const on = camera.setCamera('cam1');
    await vi.waitFor(() => expect(ports.publishTrack).toHaveBeenCalled());
    const off = camera.setCamera(undefined);
    const media = live()[0] as unknown as MediaStreamTrack;
    const track = new FakeTrack(media);
    publishing.resolve({ videoTrack: track });
    await Promise.all([on, off]);
    expect(live()).toEqual([]);
    expect(ports.unpublishTrack).toHaveBeenCalledWith(track, true);
    // Taken down where it was published: the off that follows finds no camera to close.
    expect(track.attach).not.toHaveBeenCalled();
    expect(ports.unpublishTrack).toHaveBeenCalledOnce();
  });

  it('drops a switch overtaken while its camera opens, keeping the later one', async () => {
    const { ports, camera, opened, live } = setup();
    await camera.setCamera('cam1');
    const pending = new FakeMedia();
    const opening = deferred<MediaStream>();
    ports.getUserMedia.mockReturnValueOnce(opening.promise);
    const second = camera.setCamera('cam2');
    await vi.waitFor(() => expect(ports.getUserMedia).toHaveBeenCalledTimes(2));
    const third = camera.setCamera('cam3');
    opening.resolve({ getVideoTracks: () => [pending] } as unknown as MediaStream);
    await Promise.all([second, third]);
    expect(pending.readyState).toBe('ended');
    expect(live()).toEqual([opened[1]]);
    expect(ports.publishTrack).toHaveBeenCalledOnce();
  });

  it('counts a camera unplugged before it was published as lost', async () => {
    const { ports, events, camera, live } = setup();
    ports.publishTrack.mockImplementationOnce((media) => {
      (media as unknown as FakeMedia).end();
      return Promise.resolve({ videoTrack: new FakeTrack(media) });
    });
    await camera.setCamera('cam1');
    await vi.waitFor(() => expect(ports.unpublishTrack).toHaveBeenCalled());
    expect(events.cameraLost).toHaveBeenCalledOnce();
    expect(live()).toEqual([]);
  });

  it('stops the camera when publishing fails, or gives no video', async () => {
    const { ports, camera, live } = setup();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    ports.publishTrack.mockRejectedValueOnce(new Error('not connected'));
    await expect(camera.setCamera('cam1')).rejects.toThrow('not connected');
    ports.publishTrack.mockResolvedValueOnce({});
    await expect(camera.setCamera('cam1')).rejects.toThrow('not published as video');
    expect(live()).toEqual([]);
    ports.getUserMedia.mockResolvedValueOnce({
      getVideoTracks: () => [],
    } as unknown as MediaStream);
    await expect(camera.setCamera('cam1')).rejects.toThrow('gave no video');
  });

  it('turns off, and says so, when the system ends the camera', async () => {
    const { ports, events, camera, opened } = setup();
    await camera.setCamera('cam1');
    opened[0]?.end();
    await vi.waitFor(() => expect(ports.unpublishTrack).toHaveBeenCalled());
    expect(events.cameraLost).toHaveBeenCalledOnce();
    opened[0]?.end();
    expect(events.cameraLost).toHaveBeenCalledOnce();
  });

  it('still releases the camera when unpublishing fails', async () => {
    const { ports, camera, live } = setup();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await camera.setCamera('cam1');
    ports.unpublishTrack.mockRejectedValueOnce(new Error('reconnecting'));
    await camera.setCamera(undefined);
    expect(live()).toEqual([]);
  });
});
