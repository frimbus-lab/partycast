import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { DEFAULT_SETTINGS } from '../../shared/settings';
import { App } from '../App';
import type { Locale } from '../i18n/translate';
import { testServices } from '../test-support/render';
import { browserMedia, type ListedDevice } from './media';

const headset: ListedDevice = { kind: 'microphone', deviceId: 'mic-1', label: 'USB Headset' };
const laptop: ListedDevice = {
  kind: 'microphone',
  deviceId: 'mic-2',
  label: 'Built-in Microphone',
};
const speakers: ListedDevice = { kind: 'speaker', deviceId: 'out-1', label: 'Speakers' };
const systemEntry: ListedDevice = {
  kind: 'microphone',
  deviceId: 'default',
  label: 'Default - USB Headset',
};

async function openVoice(options: { devices?: ListedDevice[]; locale?: Locale } = {}) {
  const services = testServices(options.locale);
  services.media.devices = options.devices ?? [systemEntry, headset, laptop, speakers];
  render(<App services={services} />);
  await screen.findByRole('heading', { level: 1 });
  act(() => services.overlays.openSettings('voice'));
  await screen.findByRole('combobox', { name: /^(Microphone|Microfone)$/ });
  return services;
}

const select = (name: string) => screen.getByRole('combobox', { name }) as HTMLSelectElement;

describe('Voice & Video', () => {
  it('asks for the microphone and camera only when opened, then names the devices', async () => {
    const services = testServices();
    render(<App services={services} />);
    await screen.findByRole('heading', { level: 1 });
    expect(services.media.ask).not.toHaveBeenCalled();
    act(() => services.overlays.openSettings('voice'));
    await screen.findByRole('combobox', { name: 'Microphone' });
    expect(services.media.ask.mock.calls).toEqual([['audio'], ['video']]);
  });

  it('offers "System default" first, then each device, never Chromium’s own entries', async () => {
    await openVoice();
    const options = [...select('Microphone').options].map((option) => option.text);
    expect(options).toEqual(['System default', 'USB Headset', 'Built-in Microphone']);
    expect(select('Microphone').value).toBe('');
    expect([...select('Camera').options].map((option) => option.text)).toEqual(['System default']);
  });

  it('remembers the chosen device by id and label, and "System default" as nothing', async () => {
    const { bridge } = await openVoice();
    fireEvent.change(select('Microphone'), { target: { value: 'mic-1' } });
    await waitFor(() =>
      expect(bridge.settings.change).toHaveBeenLastCalledWith({
        devices: { ...DEFAULT_SETTINGS.devices, microphone: { id: 'mic-1', label: 'USB Headset' } },
      }),
    );
    expect(select('Microphone').value).toBe('mic-1');
    fireEvent.change(select('Speakers'), { target: { value: 'out-1' } });
    fireEvent.change(select('Microphone'), { target: { value: '' } });
    await waitFor(() =>
      expect(bridge.settings.change).toHaveBeenLastCalledWith({
        devices: { ...DEFAULT_SETTINGS.devices, speaker: { id: 'out-1', label: 'Speakers' } },
      }),
    );
  });

  it('finds a remembered device by its label when its id changed', async () => {
    const services = testServices();
    services.bridge.changeSettings({
      ...DEFAULT_SETTINGS,
      devices: { ...DEFAULT_SETTINGS.devices, microphone: { id: 'old', label: 'USB Headset' } },
    });
    await services.settings.load();
    services.media.devices = [headset];
    render(<App services={services} />);
    await screen.findByRole('heading', { level: 1 });
    act(() => services.overlays.openSettings('voice'));
    await waitFor(() => expect(select('Microphone').value).toBe('mic-1'));
    expect(screen.queryByText(/is not connected/)).toBeNull();
  });

  it('keeps a missing device chosen, and says the system default is used meanwhile', async () => {
    const services = testServices();
    services.bridge.changeSettings({
      ...DEFAULT_SETTINGS,
      devices: { ...DEFAULT_SETTINGS.devices, camera: { id: 'cam-9', label: 'Webcam' } },
    });
    await services.settings.load();
    services.media.devices = [headset];
    render(<App services={services} />);
    await screen.findByRole('heading', { level: 1 });
    act(() => services.overlays.openSettings('voice'));
    await waitFor(() => expect(select('Camera').value).toBe('cam-9'));
    expect(select('Camera').selectedOptions[0]?.text).toBe('Webcam (not connected)');
    expect(
      screen.getByText(
        'Webcam is not connected, so PartyCast uses the system default until it is.',
      ),
    ).toBeDefined();
    act(() => services.media.plug([{ kind: 'camera', deviceId: 'cam-9', label: 'Webcam' }]));
    await waitFor(() => expect(screen.queryByText(/is not connected/)).toBeNull());
  });

  it('says when a device was not changed', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { bridge } = await openVoice();
    bridge.settings.change.mockRejectedValueOnce(new Error('disk full'));
    fireEvent.change(select('Microphone'), { target: { value: 'mic-2' } });
    expect((await screen.findByRole('alert')).textContent).toBe(
      'The device was not changed. Try again.',
    );
  });

  it('says, under each picker, which kind was refused; speakers follow the microphone', async () => {
    const services = testServices();
    services.media.answers = { audio: 'denied', video: 'none' };
    render(<App services={services} />);
    await screen.findByRole('heading', { level: 1 });
    act(() => services.overlays.openSettings('voice'));
    await screen.findByRole('combobox', { name: 'Microphone' });
    const alerts = screen.getAllByRole('alert').map((alert) => alert.textContent);
    expect(alerts).toHaveLength(2);
    expect(alerts[0]).toMatch(/may not use your microphone/);
    expect(alerts[1]).toMatch(/^Speakers are named only/);
    const notes = document.getElementById(
      select('Microphone').getAttribute('aria-describedby') ?? '',
    );
    expect(notes?.textContent).toMatch(/may not use your microphone/);
    expect(select('Camera').hasAttribute('aria-describedby')).toBe(false);
  });

  it('does not ask again for devices the system already names', async () => {
    const services = await openVoice({
      devices: [headset, { kind: 'camera', deviceId: 'cam', label: 'Webcam' }],
    });
    expect(services.media.ask).not.toHaveBeenCalled();
  });

  it('shows only the latest list when devices change quickly', async () => {
    const services = await openVoice();
    let release: (devices: ListedDevice[]) => void = () => undefined;
    services.media.list.mockImplementationOnce(() => new Promise((resolve) => (release = resolve)));
    act(() => services.media.plug([laptop]));
    act(() => services.media.plug([headset]));
    await waitFor(() => expect(select('Microphone').options).toHaveLength(2));
    await act(async () => release([laptop, headset, speakers]));
    expect([...select('Microphone').options].map((option) => option.text)).toEqual([
      'System default',
      'USB Headset',
    ]);
  });

  it('links the not-connected note to its picker, and names a device without a label', async () => {
    const services = testServices();
    services.bridge.changeSettings({
      ...DEFAULT_SETTINGS,
      devices: { ...DEFAULT_SETTINGS.devices, microphone: { id: 'old', label: '' } },
    });
    await services.settings.load();
    services.media.devices = [headset];
    render(<App services={services} />);
    await screen.findByRole('heading', { level: 1 });
    act(() => services.overlays.openSettings('voice'));
    await waitFor(() => expect(select('Microphone').value).toBe('old'));
    expect(select('Microphone').selectedOptions[0]?.text).toBe('Unnamed device (not connected)');
    const note = document.getElementById(
      select('Microphone').getAttribute('aria-describedby') ?? '',
    );
    expect(note?.textContent).toBe(
      'Unnamed device is not connected, so PartyCast uses the system default until it is.',
    );
  });

  it('names devices without a label, and speaks Brazilian Portuguese', async () => {
    await openVoice({
      devices: [{ kind: 'microphone', deviceId: 'x', label: '' }],
      locale: 'pt-BR',
    });
    expect([...select('Microfone').options].map((option) => option.text)).toEqual([
      'Padrão do sistema',
      'Dispositivo 1',
    ]);
  });
});

describe('browserMedia', () => {
  function devices(overrides: Partial<MediaDevices> = {}) {
    const stop = vi.fn();
    const target = new EventTarget();
    return {
      stop,
      port: {
        getUserMedia: vi.fn(() => Promise.resolve({ getTracks: () => [{ stop }] })),
        enumerateDevices: vi.fn(() =>
          Promise.resolve([
            { kind: 'audioinput', deviceId: 'a', label: 'Mic' },
            { kind: 'videoinput', deviceId: 'v', label: 'Cam' },
            { kind: 'audiooutput', deviceId: 'o', label: 'Out' },
            { kind: 'other', deviceId: 'z', label: 'Z' },
          ]),
        ),
        addEventListener: target.addEventListener.bind(target),
        removeEventListener: target.removeEventListener.bind(target),
        dispatchEvent: target.dispatchEvent.bind(target),
        ...overrides,
      } as unknown as MediaDevices,
    };
  }

  it('asks, lets the device go at once, and lists the three kinds', async () => {
    const { port, stop } = devices();
    const media = browserMedia(port);
    expect(await media.ask('audio')).toBe('granted');
    expect(stop).toHaveBeenCalled();
    expect((await media.list()).map((device) => device.kind)).toEqual([
      'microphone',
      'camera',
      'speaker',
    ]);
    const listener = vi.fn();
    const off = media.onChange(listener);
    port.dispatchEvent(new Event('devicechange'));
    off();
    port.dispatchEvent(new Event('devicechange'));
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('does not open a device the system already granted or refused', async () => {
    const answer = (state: PermissionState) =>
      ({ query: vi.fn(() => Promise.resolve({ state })) }) as unknown as Permissions;
    const granted = devices();
    expect(await browserMedia(granted.port, answer('granted')).ask('video')).toBe('granted');
    expect(granted.port.getUserMedia).not.toHaveBeenCalled();
    expect(await browserMedia(granted.port, answer('denied')).ask('audio')).toBe('denied');
    expect(granted.port.getUserMedia).not.toHaveBeenCalled();
    expect(await browserMedia(granted.port, answer('prompt')).ask('audio')).toBe('granted');
    expect(granted.port.getUserMedia).toHaveBeenCalledTimes(1);
    const unknown = {
      query: () => Promise.reject(new TypeError('camera')),
    } as unknown as Permissions;
    expect(await browserMedia(granted.port, unknown).ask('video')).toBe('granted');
  });

  it('tells a refusal from a missing device, and works without media support', async () => {
    const refusal = Object.assign(new Error('no'), { name: 'NotAllowedError' });
    const absent = Object.assign(new Error('none'), { name: 'NotFoundError' });
    expect(
      await browserMedia(devices({ getUserMedia: () => Promise.reject(refusal) }).port).ask(
        'video',
      ),
    ).toBe('denied');
    expect(
      await browserMedia(devices({ getUserMedia: () => Promise.reject(absent) }).port).ask('video'),
    ).toBe('none');
    const none = browserMedia(undefined);
    expect(await none.ask('audio')).toBe('none');
    expect(await none.list()).toEqual([]);
    none.onChange(() => undefined)();
  });
});
