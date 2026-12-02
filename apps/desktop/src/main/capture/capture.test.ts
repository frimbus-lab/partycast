import { describe, expect, it, vi } from 'vitest';

import type { AppAudioSupport } from '../../shared/app-audio';
import type { CaptureSource, PickerRequest } from '../../shared/capture';
import { DEFAULT_SETTINGS } from '../../shared/settings';
import { BASE_THEMES } from '../themes/builtins';
import { CaptureGate, CHOICE_TTL_MS } from './gate';
import { type PickerPorts, ScreenPicker } from './picker';

const SCREEN: CaptureSource = {
  id: 'screen:0:0',
  name: 'Entire screen',
  kind: 'screen',
  thumbnail: '',
  icon: '',
};
const WINDOW: CaptureSource = {
  id: 'window:42:0',
  name: 'Editor',
  kind: 'window',
  thumbnail: '',
  icon: '',
};

const CHOICE = { sourceId: SCREEN.id, audio: 'system', quality: 'standard' } as const;

function setup(
  options: { systemAudio?: boolean; appAudio?: AppAudioSupport; answer?: unknown } = {},
) {
  let now = 1_000;
  const clock = { advance: (ms: number) => (now += ms) };
  const gate = new CaptureGate(() => now);
  const ports = {
    sources: vi.fn<PickerPorts['sources']>(() => Promise.resolve([SCREEN, WINDOW])),
    look: () => ({
      locale: 'en' as const,
      theme: BASE_THEMES.dark,
      appearance: DEFAULT_SETTINGS.appearance,
    }),
    systemAudio: options.systemAudio ?? true,
    appAudio: vi.fn<PickerPorts['appAudio']>((allowed) =>
      allowed ? (options.appAudio ?? 'available') : 'notAllowed',
    ),
    appChoice: { arm: vi.fn<PickerPorts['appChoice']['arm']>(), disarm: vi.fn() },
    quality: {
      last: vi.fn<PickerPorts['quality']['last']>(() => 'standard'),
      remember: vi.fn<PickerPorts['quality']['remember']>(),
    },
    close: vi.fn<PickerPorts['close']>(),
    show: vi.fn<PickerPorts['show']>(() =>
      Promise.resolve('answer' in options ? options.answer : { ...CHOICE, sourceId: WINDOW.id }),
    ),
  };
  return { gate, ports, clock, picker: new ScreenPicker(ports, gate) };
}

const shown = (ports: ReturnType<typeof setup>['ports']): PickerRequest | undefined =>
  ports.show.mock.calls[0]?.[0] as PickerRequest | undefined;

describe('CaptureGate', () => {
  it('denies capture until the person chooses', () => {
    const { gate } = setup();
    expect(gate.waiting()).toBe(false);
    expect(gate.grant(['video'])).toBe(false);
    expect(gate.take()).toBeUndefined();
  });

  it('grants one permission, then one display-media answer, for each choice', () => {
    const { gate } = setup();
    const choice = { source: { id: SCREEN.id, name: SCREEN.name }, audio: false };
    gate.allow(choice);
    expect(gate.waiting()).toBe(true);
    expect(gate.grant(['video'])).toBe(true);
    expect(gate.grant(['video'])).toBe(false);
    expect(gate.take()).toEqual(choice);
    expect(gate.take()).toBeUndefined();
    expect(gate.waiting()).toBe(false);
  });

  it('answers no display-media request whose permission was not granted first', () => {
    const { gate } = setup();
    gate.allow({ source: { id: SCREEN.id, name: SCREEN.name }, audio: false });
    expect(gate.take()).toBeUndefined();
    expect(gate.grant(['video'])).toBe(false);
  });

  it('grants audio only when the person chose to share it', () => {
    const { gate } = setup();
    gate.allow({ source: { id: SCREEN.id, name: SCREEN.name }, audio: false });
    expect(gate.grant(['video', 'audio'])).toBe(false);
    expect(gate.grant(['video'])).toBe(true);
    gate.allow({ source: { id: SCREEN.id, name: SCREEN.name }, audio: true });
    expect(gate.grant(['audio', 'video'])).toBe(true);
  });

  it('forgets a choice when cleared', () => {
    const { gate } = setup();
    gate.allow({ source: { id: SCREEN.id, name: SCREEN.name }, audio: false });
    gate.clear();
    expect(gate.waiting()).toBe(false);
  });

  it('forgets a choice not used in time', () => {
    const { gate, clock } = setup();
    gate.allow({ source: { id: SCREEN.id, name: SCREEN.name }, audio: false });
    clock.advance(CHOICE_TTL_MS + 1);
    expect(gate.waiting()).toBe(false);
    expect(gate.grant(['video'])).toBe(false);
  });
});

describe('ScreenPicker', () => {
  it('shows the sources, then opens the gate for the one chosen, with audio', async () => {
    const { picker, ports, gate } = setup();
    expect(await picker.pick({ audio: true })).toEqual({
      ok: true,
      audio: 'system',
      quality: 'standard',
    });
    expect(shown(ports)).toMatchObject({
      locale: 'en',
      sources: [SCREEN, WINDOW],
      audio: 'available',
      appAudio: 'available',
      quality: 'standard',
    });
    expect(ports.appChoice.arm).not.toHaveBeenCalled();
    expect(ports.quality.remember).not.toHaveBeenCalled();
    expect(gate.grant(['video'])).toBe(true);
    expect(gate.take()).toEqual({ source: { id: WINDOW.id, name: WINDOW.name }, audio: true });
  });

  it('offers audio only where the server and the system allow it', async () => {
    const notAllowed = setup();
    expect(await notAllowed.picker.pick({ audio: false })).toMatchObject({
      ok: true,
      audio: 'none',
    });
    expect(shown(notAllowed.ports)?.audio).toBe('notAllowed');
    expect(shown(notAllowed.ports)?.appAudio).toBe('notAllowed');
    const unsupported = setup({ systemAudio: false });
    expect(await unsupported.picker.pick({ audio: true })).toMatchObject({
      ok: true,
      audio: 'none',
    });
    expect(shown(unsupported.ports)?.audio).toBe('unsupported');
    unsupported.gate.grant(['video']);
    expect(unsupported.gate.take()?.audio).toBe(false);
  });

  it('opens nothing when the picker closes, or answers with a source it did not list', async () => {
    const unknown = { ...CHOICE, sourceId: 'screen:9:9' };
    const noQuality = { sourceId: SCREEN.id, audio: 'none' };
    const badQuality = { ...CHOICE, quality: 'ultra' };
    const oldAudio = { ...CHOICE, audio: true };
    for (const answer of [null, unknown, { sourceId: 7 }, noQuality, badQuality, oldAudio]) {
      const { picker, gate } = setup({ answer });
      expect(await picker.pick({ audio: true })).toEqual({ ok: false, reason: 'cancelled' });
      expect(gate.waiting()).toBe(false);
    }
  });

  it('starts at the quality chosen last, and remembers a new one', async () => {
    const { picker, ports } = setup({ answer: { ...CHOICE, quality: 'highest' } });
    ports.quality.last.mockReturnValue('high');
    expect(await picker.pick({ audio: false })).toMatchObject({ ok: true, quality: 'highest' });
    expect(shown(ports)?.quality).toBe('high');
    expect(ports.quality.remember).toHaveBeenCalledWith('highest');
  });

  it('closes the picker and opens nothing when the share is cancelled', async () => {
    const { picker, ports, gate } = setup();
    let close: (answer: unknown) => void = () => undefined;
    ports.show.mockReturnValueOnce(new Promise((resolve) => (close = resolve)));
    ports.close.mockImplementation(() => close({ ...CHOICE, audio: 'none' }));
    const picking = picker.pick({ audio: false });
    await vi.waitFor(() => expect(ports.show).toHaveBeenCalled());
    picker.cancel();
    expect(await picking).toEqual({ ok: false, reason: 'cancelled' });
    expect(gate.waiting()).toBe(false);
  });

  it('forgets a choice already made when the share is cancelled', async () => {
    const { picker, gate, ports } = setup();
    await picker.pick({ audio: false });
    picker.cancel();
    expect(gate.grant(['video'])).toBe(false);
    expect(ports.appChoice.disarm).toHaveBeenCalled();
  });

  it('shows one picker at a time, and none when there is nothing to share', async () => {
    const { picker, ports } = setup();
    let close: (answer: unknown) => void = () => undefined;
    ports.show.mockReturnValueOnce(new Promise((resolve) => (close = resolve)));
    const first = picker.pick({ audio: false });
    await vi.waitFor(() => expect(ports.show).toHaveBeenCalled());
    expect(await picker.pick({ audio: false })).toEqual({ ok: false, reason: 'busy' });
    close(null);
    await first;
    ports.sources.mockResolvedValueOnce([]);
    expect(await picker.pick({ audio: false })).toEqual({ ok: false, reason: 'unavailable' });
  });
});

describe("ScreenPicker, one application's sound", () => {
  const APP = { ...CHOICE, sourceId: WINDOW.id, audio: 'app' } as const;

  it('arms the sound of the window chosen, and captures its picture without audio', async () => {
    const { picker, ports, gate } = setup({ answer: APP });
    expect(await picker.pick({ audio: true })).toEqual({
      ok: true,
      audio: 'app',
      quality: 'standard',
      app: WINDOW.name,
    });
    expect(ports.appChoice.arm).toHaveBeenCalledWith({ window: '42', name: WINDOW.name });
    expect(gate.grant(['video', 'audio'])).toBe(false);
    expect(gate.grant(['video'])).toBe(true);
    expect(gate.take()?.audio).toBe(false);
  });

  it("shares no sound, never another, when the window's own was not offered", async () => {
    const cases = [
      setup({ answer: { ...APP, sourceId: SCREEN.id } }),
      setup({ answer: APP, appAudio: 'missing' }),
      setup({ answer: APP, appAudio: 'unsupported' }),
    ];
    for (const { picker, ports, gate } of cases) {
      expect(await picker.pick({ audio: true })).toMatchObject({ ok: true, audio: 'none' });
      expect(ports.appChoice.arm).not.toHaveBeenCalled();
      expect(ports.appChoice.disarm).toHaveBeenCalled();
      gate.grant(['video']);
      expect(gate.take()?.audio).toBe(false);
    }
    const notAllowed = setup({ answer: APP });
    expect(await notAllowed.picker.pick({ audio: false })).toMatchObject({ audio: 'none' });
  });

  it('arms nothing for a window whose id names no handle', async () => {
    const odd: CaptureSource = { ...WINDOW, id: 'window:0042:0' };
    const { picker, ports } = setup({ answer: { ...APP, sourceId: odd.id } });
    ports.sources.mockResolvedValueOnce([odd]);
    expect(await picker.pick({ audio: true })).toMatchObject({ ok: true, audio: 'none' });
    expect(ports.appChoice.arm).not.toHaveBeenCalled();
  });
});
