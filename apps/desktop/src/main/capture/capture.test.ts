import { describe, expect, it, vi } from 'vitest';

import type { PickerRequest, PickResult } from '../../shared/capture';
import {
  capture,
  opened,
  type PickerSetup,
  pickerSetup,
  SCREEN,
  WINDOW,
} from '../test-support/picker';
import { CHOICE_TTL_MS } from './gate';

const CHOICE = { sourceId: SCREEN.id, audio: 'system', quality: 'standard' } as const;

/**
 * A picker whose window answers `answer` (by default the window, with the computer's
 * sound) as soon as it opens.
 */
function setup(options: PickerSetup & { answer?: unknown } = {}) {
  const parts = pickerSetup(options);
  const answer = 'answer' in options ? options.answer : { ...CHOICE, sourceId: WINDOW.id };
  parts.window.opened.mockImplementation((_request, events) => events.choose(answer));
  return parts;
}

const shown = (parts: ReturnType<typeof setup>): PickerRequest | undefined => parts.window.request;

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

  it('knows whether the display-media answer carried a given choice', () => {
    const { gate } = setup();
    const choice = { source: { id: SCREEN.id, name: SCREEN.name }, audio: false };
    gate.allow(choice);
    expect(gate.took(choice)).toBe(false);
    capture(gate);
    expect(gate.took(choice)).toBe(true);
    expect(gate.took({ ...choice })).toBe(false);
    gate.clear();
    expect(gate.took(choice)).toBe(false);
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
    const parts = setup();
    const { picker, ports, gate } = parts;
    expect(await picker.pick({ audio: true })).toEqual({
      ok: true,
      audio: 'system',
      quality: 'standard',
    });
    expect(shown(parts)).toMatchObject({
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
    expect(shown(notAllowed)?.audio).toBe('notAllowed');
    expect(shown(notAllowed)?.appAudio).toBe('notAllowed');
    const unsupported = setup({ systemAudio: false });
    expect(await unsupported.picker.pick({ audio: true })).toMatchObject({
      ok: true,
      audio: 'none',
    });
    expect(shown(unsupported)?.audio).toBe('unsupported');
    expect(capture(unsupported.gate)?.audio).toBe(false);
  });

  it('opens nothing when the picker closes, or answers with a source it did not list', async () => {
    const unknown = { ...CHOICE, sourceId: 'screen:9:9' };
    const noQuality = { sourceId: SCREEN.id, audio: 'none' };
    const badQuality = { ...CHOICE, quality: 'ultra' };
    const oldAudio = { ...CHOICE, audio: true };
    for (const answer of [null, unknown, { sourceId: 7 }, noQuality, badQuality, oldAudio]) {
      const { picker, gate, window } = setup({ answer });
      expect(await picker.pick({ audio: true })).toEqual({ ok: false, reason: 'cancelled' });
      expect(gate.waiting()).toBe(false);
      expect(window.open).toBe(false);
      expect(picker.phase).toBe('idle');
    }
  });

  it('starts at the quality chosen last, and remembers a new one', async () => {
    const parts = setup({ answer: { ...CHOICE, quality: 'highest' } });
    parts.ports.quality.last.mockReturnValue('high');
    expect(await parts.picker.pick({ audio: false })).toMatchObject({
      ok: true,
      quality: 'highest',
    });
    expect(shown(parts)?.quality).toBe('high');
    expect(parts.ports.quality.remember).toHaveBeenCalledWith('highest');
  });

  it('closes the picker and opens nothing when the share is cancelled while choosing', async () => {
    const { picker, window, gate } = pickerSetup();
    const picking = picker.pick({ audio: false });
    await opened(window);
    picker.cancel();
    expect(window.open).toBe(false);
    window.choose(CHOICE);
    expect(await picking).toEqual({ ok: false, reason: 'cancelled' });
    expect(gate.waiting()).toBe(false);
  });

  it('closes nothing it has not opened when cancelled while listing', async () => {
    const { picker, ports, window } = pickerSetup();
    let list: (sources: never[]) => void = () => undefined;
    ports.sources.mockReturnValueOnce(new Promise((resolve) => (list = resolve)));
    const picking = picker.pick({ audio: false });
    picker.cancel();
    list([]);
    expect(await picking).toEqual({ ok: false, reason: 'cancelled' });
    expect(window.opened).not.toHaveBeenCalled();
  });

  it('forgets a choice already made when the share is cancelled', async () => {
    const { picker, gate, ports } = setup();
    await picker.pick({ audio: false });
    picker.cancel();
    expect(gate.grant(['video'])).toBe(false);
    expect(ports.appChoice.disarm).toHaveBeenCalled();
  });

  it('shows one picker at a time, and none when there is nothing to share', async () => {
    const { picker, ports, window } = pickerSetup();
    const first = picker.pick({ audio: false });
    await opened(window);
    expect(await picker.pick({ audio: false })).toEqual({ ok: false, reason: 'busy' });
    window.closeByPerson();
    expect(await first).toEqual({ ok: false, reason: 'cancelled' });
    ports.sources.mockResolvedValueOnce([]);
    expect(await picker.pick({ audio: false })).toEqual({ ok: false, reason: 'unavailable' });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    ports.sources.mockRejectedValueOnce(new Error('no capturer'));
    const failed: PickResult = await picker.pick({ audio: false });
    expect(failed).toEqual({ ok: false, reason: 'unavailable' });
    expect(picker.phase).toBe('idle');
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
      expect(capture(gate)?.audio).toBe(false);
    }
    const notAllowed = setup({ answer: APP });
    expect(await notAllowed.picker.pick({ audio: false })).toMatchObject({ audio: 'none' });
  });

  it('arms nothing for a window whose id names no handle', async () => {
    const odd = { ...WINDOW, id: 'window:0042:0' };
    const { picker, ports } = setup({ answer: { ...APP, sourceId: odd.id } });
    ports.sources.mockResolvedValueOnce([odd]);
    expect(await picker.pick({ audio: true })).toMatchObject({ ok: true, audio: 'none' });
    expect(ports.appChoice.arm).not.toHaveBeenCalled();
  });
});
