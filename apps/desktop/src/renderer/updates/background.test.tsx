import { act, render, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { NO_MEDIA } from '../../shared/updates';
import { testServices } from '../test-support/render';
import { IDLE } from '../voice/voice-view';
import { mediaActivity, useMediaReporting, useTrayAndQuit } from './background';

describe('live media', () => {
  const connected = { ...IDLE, phase: 'connected' as const };

  it('is nothing outside voice', () => {
    expect(mediaActivity(IDLE, 'voiceActivity', false)).toEqual(NO_MEDIA);
  });

  it('has the microphone live in voice unless muted, deafened or only listening', () => {
    expect(mediaActivity(connected, 'voiceActivity', false)).toMatchObject({
      voice: true,
      microphone: true,
    });
    expect(mediaActivity({ ...connected, selfMute: true }, 'voiceActivity', false)).toMatchObject({
      microphone: false,
      muted: true,
    });
    expect(mediaActivity({ ...connected, selfDeaf: true }, 'voiceActivity', false)).toMatchObject({
      microphone: false,
      deafened: true,
    });
    expect(
      mediaActivity({ ...connected, listenOnly: true }, 'voiceActivity', false).microphone,
    ).toBe(false);
  });

  it('has the microphone live with push-to-talk only while the key is held', () => {
    expect(mediaActivity(connected, 'pushToTalk', false).microphone).toBe(false);
    expect(mediaActivity({ ...connected, talking: true }, 'pushToTalk', false).microphone).toBe(
      true,
    );
  });

  it('is in voice, without the microphone, while joining', () => {
    expect(mediaActivity({ ...IDLE, phase: 'joining' }, 'voiceActivity', false)).toMatchObject({
      voice: true,
      microphone: false,
    });
  });

  it('passes on whether work is unsent', () => {
    expect(mediaActivity(IDLE, 'voiceActivity', true)).toEqual({ ...NO_MEDIA, unsentWork: true });
  });

  it('includes the camera from the click until the device is released', () => {
    for (const state of ['starting', 'on', 'stopping'] as const) {
      const camera = { allowed: true, state, blurSlow: false };
      expect(mediaActivity({ ...IDLE, camera }, 'voiceActivity', false).camera).toBe(true);
    }
    expect(mediaActivity(IDLE, 'voiceActivity', false).camera).toBe(false);
  });

  it('is watching while any video is chosen to watch', () => {
    const watch = { ...IDLE.watch, watching: ['screen:2'] };
    expect(mediaActivity({ ...connected, watch }, 'voiceActivity', false).watching).toBe(true);
    expect(mediaActivity(connected, 'voiceActivity', false).watching).toBe(false);
  });

  it('includes a screen share from the moment it starts', () => {
    const share = { ...IDLE.share, state: 'starting' as const };
    expect(mediaActivity({ ...connected, share }, 'voiceActivity', false).screen).toBe(true);
  });
});

function Hooks({ services }: { services: ReturnType<typeof testServices> }) {
  useMediaReporting(services);
  useTrayAndQuit(services);
  return null;
}

describe('the window in the background', () => {
  it('reports live media once per change', async () => {
    const services = testServices();
    const { unmount } = render(<Hooks services={services} />);
    expect(services.bridge.app.reportMedia).toHaveBeenCalledWith(NO_MEDIA);
    act(() => services.voice.setMute(true));
    await waitFor(() =>
      expect(services.bridge.app.reportMedia).toHaveBeenLastCalledWith({
        ...NO_MEDIA,
        muted: true,
      }),
    );
    act(() => services.voice.setMute(true));
    expect(services.bridge.app.reportMedia).toHaveBeenCalledTimes(2);
    unmount();
    act(() => services.voice.setMute(false));
    expect(services.bridge.app.reportMedia).toHaveBeenCalledTimes(2);
  });

  it('reports unsent work: a draft, a message being sent, an open join', async () => {
    const services = testServices();
    render(<Hooks services={services} />);
    const last = () => services.bridge.app.reportMedia.mock.lastCall?.[0].unsentWork;
    act(() => services.drafts.save('https://a.example', 1, { text: 'hi', mentions: [] }));
    await waitFor(() => expect(last()).toBe(true));
    act(() => services.drafts.save('https://a.example', 1, { text: '', mentions: [] }));
    await waitFor(() => expect(last()).toBe(false));
    let release: () => void = () => undefined;
    act(() => {
      release = services.pendingWork.hold();
    });
    await waitFor(() => expect(last()).toBe(true));
    act(() => release());
    await waitFor(() => expect(last()).toBe(false));
  });

  it('mutes and deafens from the tray', () => {
    const services = testServices();
    render(<Hooks services={services} />);
    act(() => services.bridge.sendTrayCommand('toggleMute'));
    expect(services.voice.getView().selfMute).toBe(true);
    act(() => services.bridge.sendTrayCommand('toggleMute'));
    expect(services.voice.getView().selfMute).toBe(false);
    act(() => services.bridge.sendTrayCommand('toggleDeafen'));
    expect(services.voice.getView().selfDeaf).toBe(true);
  });

  it('leaves voice before the app quits', async () => {
    const services = testServices();
    render(<Hooks services={services} />);
    let left = false;
    services.voice.leave = () => {
      left = true;
      return Promise.resolve();
    };
    await act(() => services.bridge.beforeQuit());
    expect(left).toBe(true);
  });
});
