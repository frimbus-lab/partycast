import { describe, expect, it, vi } from 'vitest';

import {
  FakeMediaTrack as FakeMedia,
  FakeTrack,
  fakeCameraPorts,
  sendsRaw,
} from '../test-support/camera';
import { cameraConstraints, LiveKitCamera } from './livekit-camera';

/** A promise and the function that settles it, for a test to decide when. */
function deferred<T>() {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

function setup() {
  const fakes = fakeCameraPorts();
  const events = { cameraLost: vi.fn(), blurFailed: vi.fn(), blurSlow: vi.fn() };
  const camera = new LiveKitCamera(fakes.ports, events).port();
  const live = () => fakes.opened.filter((media) => media.readyState === 'live');
  /** The blur's first start, once the camera asked for it. */
  const started = async () => {
    await vi.waitFor(() => expect(fakes.blur.starts).toHaveLength(1));
    const [start] = fakes.blur.starts;
    if (!start) {
      throw new Error('Blur did not start');
    }
    return start;
  };
  return { ...fakes, events, camera, live, started };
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

describe('LiveKitCamera with background blur (ADR 0037)', () => {
  it('captures 360p24, and publishes only the blurred track, once it is ready', async () => {
    const { ports, blur, camera, live } = setup();
    expect(cameraConstraints('default', true)).toEqual({
      width: { ideal: 640, max: 640 },
      height: { ideal: 360, max: 360 },
      frameRate: { ideal: 24, max: 24 },
    });
    const on = camera.setCamera('cam1', true);
    await vi.waitFor(() => expect(blur.starts).toHaveLength(1));
    const [start] = blur.starts;
    expect(ports.getUserMedia).toHaveBeenCalledWith({
      audio: false,
      video: cameraConstraints('cam1', true),
    });
    expect(ports.publishTrack).not.toHaveBeenCalled();
    start?.ready();
    await on;
    expect(ports.publishTrack).toHaveBeenCalledExactlyOnceWith(
      start?.output,
      expect.objectContaining({ simulcast: true, videoSimulcastLayers: [expect.anything()] }),
    );
    await camera.setCamera(undefined);
    expect(live()).toEqual([]);
    expect(start?.output.readyState).toBe('ended');
  });

  it('stops the camera and publishes nothing when blur cannot start', async () => {
    const { ports, blur, camera, live } = setup();
    const on = camera.setCamera('cam1', true);
    await vi.waitFor(() => expect(blur.starts).toHaveLength(1));
    blur.starts[0]?.fail();
    await expect(on).rejects.toThrow('did not load');
    expect(live()).toEqual([]);
    expect(ports.publishTrack).not.toHaveBeenCalled();
  });

  it('silences the raw camera the moment blur turns on, then blurs it in place', async () => {
    const { ports, blur, camera, sent, opened } = setup();
    await camera.setCamera('cam1');
    const raw = opened[0];
    const blurred = camera.setCamera('cam1', true);
    // Before anything is awaited: LiveKit sends black from here on.
    expect(raw?.enabled).toBe(false);
    expect(sendsRaw(sent())).toBe(false);
    await vi.waitFor(() => expect(blur.starts).toHaveLength(1));
    blur.starts[0]?.ready();
    await blurred;
    expect(ports.publishTrack).toHaveBeenCalledOnce();
    expect(sent()).toEqual([blur.starts[0]?.output]);
    expect(raw?.readyState).toBe('ended');
  });

  it('turning blur off sends the camera itself, stopping the blur', async () => {
    const { blur, camera, sent, live, started } = setup();
    const on = camera.setCamera('cam1', true);
    (await started()).ready();
    await on;
    await camera.setCamera('cam1');
    expect(blur.starts[0]?.output.readyState).toBe('ended');
    expect(sent()).toEqual(live());
    expect(sent()[0]?.enabled).toBe(true);
  });

  it('turns off when blur breaks, saying so; and passes on that it is slow', async () => {
    const { blur, camera, events, live, started } = setup();
    const on = camera.setCamera('cam1', true);
    (await started()).ready();
    await on;
    blur.starts[0]?.watch.slow(true);
    expect(events.blurSlow).toHaveBeenCalledExactlyOnceWith(true);
    blur.starts[0]?.watch.failed();
    await vi.waitFor(() => expect(live()).toEqual([]));
    expect(events.blurFailed).toHaveBeenCalledOnce();
    // A blur no longer published says nothing more.
    blur.starts[0]?.watch.slow(false);
    blur.starts[0]?.watch.failed();
    expect(events.blurSlow).toHaveBeenCalledOnce();
    expect(events.blurFailed).toHaveBeenCalledOnce();
  });

  it('takes down a blur that broke while it was being published', async () => {
    const { ports, blur, camera, events, live, started } = setup();
    const publishing = deferred<{ videoTrack: FakeTrack }>();
    ports.publishTrack.mockReturnValueOnce(publishing.promise);
    const on = camera.setCamera('cam1', true);
    (await started()).ready();
    await vi.waitFor(() => expect(ports.publishTrack).toHaveBeenCalled());
    blur.starts[0]?.watch.failed();
    const output = blur.starts[0]?.output as unknown as MediaStreamTrack;
    publishing.resolve({ videoTrack: new FakeTrack(output) });
    await on;
    await vi.waitFor(() => expect(live()).toEqual([]));
    expect(events.blurFailed).toHaveBeenCalledOnce();
  });

  it('silences a raw camera handed over as blur turns on, and takes it down', async () => {
    const { ports, blur, camera, opened, started } = setup();
    const publishing = deferred<{ videoTrack: FakeTrack }>();
    ports.publishTrack.mockReturnValueOnce(publishing.promise);
    const raw = camera.setCamera('cam1');
    await vi.waitFor(() => expect(ports.publishTrack).toHaveBeenCalled());
    const blurred = camera.setCamera('cam1', true);
    expect(opened[0]?.enabled).toBe(false);
    const media = opened[0] as unknown as MediaStreamTrack;
    publishing.resolve({ videoTrack: new FakeTrack(media) });
    await raw;
    expect(ports.unpublishTrack).toHaveBeenCalledOnce();
    (await started()).ready();
    await blurred;
    expect(ports.publishTrack).toHaveBeenLastCalledWith(blur.starts[0]?.output, expect.anything());
  });
});
