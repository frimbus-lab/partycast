// The picker after Go live (ADR 0036): idle → listing → choosing → starting → live |
// failed → listing → choosing | closed. Every transition, and what a page that lies about
// its share can and cannot do with `settled`.

import { describe, expect, it, vi } from 'vitest';

import type { PickResult } from '../../shared/capture';
import { SHARE_FAILURES } from '../../shared/share-progress';
import { capture, opened, pickerSetup, SCREEN, WINDOW } from '../test-support/picker';
import { CHOICE_TTL_MS } from './gate';
import { START_TIMEOUT_MS } from './picker';

const SCREEN_CHOICE = { sourceId: SCREEN.id, audio: 'none', quality: 'standard' } as const;
const APP_CHOICE = { sourceId: WINDOW.id, audio: 'app', quality: 'standard' } as const;

/** A picker past Go live on `choice`: the share is starting. */
async function starting(choice: unknown = SCREEN_CHOICE) {
  const parts = pickerSetup();
  const picking = parts.picker.pick({ audio: true });
  await opened(parts.window);
  parts.window.choose(choice);
  const picked = await picking;
  return { ...parts, picked };
}

/** A picker showing that the share failed with `reason`; `next` is what the person does. */
async function failed(reason: (typeof SHARE_FAILURES)[number] = 'sourceGone') {
  const parts = await starting();
  const next = parts.picker.settled({ ok: false, reason });
  return { ...parts, next };
}

describe('the picker after Go live', () => {
  it('answers the choice at once and shows the share starting, open, with a deadline', async () => {
    const { picker, window, timers, picked } = await starting();
    expect(picked).toEqual({ ok: true, audio: 'none', quality: 'standard' });
    expect(picker.phase).toBe('starting');
    expect(window.open).toBe(true);
    expect(window.progress).toHaveBeenCalledWith({ state: 'starting' });
    expect([...timers.pending.values()].map(({ ms }) => ms)).toEqual([START_TIMEOUT_MS]);
  });

  it('closes once the share is live, after the choice was captured', async () => {
    const { picker, window, gate, timers, ports } = await starting(APP_CHOICE);
    expect(capture(gate)).toBeDefined();
    expect(await picker.settled({ ok: true })).toBeNull();
    expect(window.progress).toHaveBeenLastCalledWith({ state: 'live' });
    expect(window.open).toBe(false);
    expect(picker.phase).toBe('idle');
    expect(timers.pending.size).toBe(0);
    // The application's sound stays ready for the main window to open, once.
    expect(ports.appChoice.disarm).not.toHaveBeenCalled();
    expect(ports.abandoned).not.toHaveBeenCalled();
  });

  it('shows a failure, open, with nothing left to capture or hear', async () => {
    for (const reason of SHARE_FAILURES) {
      const { picker, window, gate, timers, ports } = await starting(APP_CHOICE);
      void picker.settled({ ok: false, reason });
      expect(window.progress).toHaveBeenLastCalledWith({ state: 'failed', reason });
      expect(window.open).toBe(true);
      expect(picker.phase).toBe('failed');
      expect(gate.waiting()).toBe(false);
      expect(capture(gate)).toBeUndefined();
      expect(ports.appChoice.disarm).toHaveBeenCalled();
      expect(timers.pending.size).toBe(0);
    }
  });

  it('lists the sources anew to choose again, and a new choice arms a new grant', async () => {
    const { picker, window, gate, ports, next } = await failed('sourceGone');
    ports.sources.mockResolvedValueOnce([WINDOW]);
    const request = await window.events?.again();
    expect(request?.sources).toEqual([WINDOW]);
    expect(picker.phase).toBe('choosing');
    expect(window.opened).toHaveBeenCalledTimes(1);
    expect(capture(gate)).toBeUndefined();
    window.choose({ ...SCREEN_CHOICE, sourceId: WINDOW.id });
    expect(await next).toEqual({ ok: true, audio: 'none', quality: 'standard' });
    expect(picker.phase).toBe('starting');
    expect(capture(gate)?.source.id).toBe(WINDOW.id);
    expect(capture(gate)).toBeUndefined();
  });

  it('closes when the person cancels after a failure, which the app hears as cancelled', async () => {
    const { picker, window, ports, next } = await failed();
    window.choose(null);
    expect(await next).toEqual({ ok: false, reason: 'cancelled' });
    expect(window.open).toBe(false);
    expect(picker.phase).toBe('idle');
    expect(ports.abandoned).not.toHaveBeenCalled();
  });

  it('closes when the window closes after a failure, or the app cancels', async () => {
    const byPerson = await failed();
    byPerson.window.closeByPerson();
    expect(await byPerson.next).toEqual({ ok: false, reason: 'cancelled' });
    const byApp = await failed();
    byApp.picker.cancel();
    expect(await byApp.next).toEqual({ ok: false, reason: 'cancelled' });
    expect(byApp.window.open).toBe(false);
  });

  it('offers no new choice once voice is gone', async () => {
    const { picker, window, ports } = await failed('disconnected');
    expect(await window.events?.again()).toBeNull();
    expect(picker.phase).toBe('failed');
    expect(ports.sources).toHaveBeenCalledTimes(1);
  });

  it('closes, answering unavailable, when choosing again finds nothing to share', async () => {
    const { picker, window, ports, next } = await failed();
    ports.sources.mockResolvedValueOnce([]);
    expect(await window.events?.again()).toBeNull();
    expect(await next).toEqual({ ok: false, reason: 'unavailable' });
    expect(window.open).toBe(false);
    expect(picker.phase).toBe('idle');
  });

  it('stops the share starting when the person cancels it, or closes the window', async () => {
    for (const close of ['cancel', 'window'] as const) {
      const { picker, window, gate, ports, timers } = await starting(APP_CHOICE);
      close === 'cancel' ? window.choose(null) : window.closeByPerson();
      expect(ports.abandoned).toHaveBeenCalledExactlyOnceWith('cancelled');
      expect(window.open).toBe(false);
      expect(gate.waiting()).toBe(false);
      expect(ports.appChoice.disarm).toHaveBeenCalled();
      expect(timers.pending.size).toBe(0);
      expect(picker.phase).toBe('idle');
    }
  });

  it('closes and calls the share off when the app never reports', async () => {
    const { picker, window, gate, ports, timers } = await starting();
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    timers.fire();
    expect(ports.abandoned).toHaveBeenCalledExactlyOnceWith('timeout');
    expect(window.open).toBe(false);
    expect(gate.waiting()).toBe(false);
    expect(picker.phase).toBe('idle');
  });

  it('closes without calling back when the app itself stops the share starting', async () => {
    const { picker, window, ports, timers } = await starting();
    picker.cancel();
    expect(window.open).toBe(false);
    expect(ports.abandoned).not.toHaveBeenCalled();
    expect(timers.pending.size).toBe(0);
  });

  it('keeps the gate as narrow as before: one capture, within its time, while starting', async () => {
    const late = await starting();
    late.clock.advance(CHOICE_TTL_MS + 1);
    expect(capture(late.gate)).toBeUndefined();
    const once = await starting();
    expect(capture(once.gate)).toBeDefined();
    expect(capture(once.gate)).toBeUndefined();
  });
});

describe('what a page can do with settled', () => {
  it('nothing when no share is starting: idle, still choosing, or after it closed', async () => {
    const { picker, window, ports } = pickerSetup();
    expect(await picker.settled({ ok: true })).toBeNull();
    expect(await picker.settled({ ok: false, reason: 'denied' })).toBeNull();
    const picking = picker.pick({ audio: false });
    await opened(window);
    expect(await picker.settled({ ok: false, reason: 'publish' })).toBeNull();
    expect(window.progress).not.toHaveBeenCalled();
    expect(picker.phase).toBe('choosing');
    window.closeByPerson();
    await picking;
    expect(await picker.settled({ ok: true })).toBeNull();
    expect(ports.abandoned).not.toHaveBeenCalled();
  });

  it('nothing with live for a choice that was never captured', async () => {
    const { picker, window, gate, timers } = await starting();
    expect(await picker.settled({ ok: true })).toBeNull();
    // The legacy call's permission is no capture of this choice either.
    expect(gate.grant(['video'])).toBe(true);
    expect(await picker.settled({ ok: true })).toBeNull();
    expect(window.open).toBe(true);
    expect(picker.phase).toBe('starting');
    expect(timers.pending.size).toBe(1);
  });

  it('nothing the second time: one report a share', async () => {
    const live = await starting();
    capture(live.gate);
    await live.picker.settled({ ok: true });
    expect(await live.picker.settled({ ok: true })).toBeNull();
    expect(await live.picker.settled({ ok: false, reason: 'denied' })).toBeNull();
    expect(live.window.progress).toHaveBeenCalledTimes(2);
    const twice = await failed('full');
    expect(await twice.picker.settled({ ok: false, reason: 'denied' })).toBeNull();
    expect(await twice.picker.settled({ ok: true })).toBeNull();
    expect(twice.window.progress).toHaveBeenLastCalledWith({ state: 'failed', reason: 'full' });
  });

  it('nothing after the timeout closed the picker', async () => {
    const { picker, gate, timers } = await starting();
    capture(gate);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    timers.fire();
    expect(await picker.settled({ ok: true })).toBeNull();
    expect(await picker.settled({ ok: false, reason: 'publish' })).toBeNull();
  });

  it('never a second capture: failing, even after capturing, leaves nothing to take', async () => {
    const { picker, gate, window } = await starting();
    capture(gate);
    void picker.settled({ ok: false, reason: 'publish' });
    expect(gate.grant(['video'])).toBe(false);
    window.choose(SCREEN_CHOICE);
    expect(gate.waiting()).toBe(false);
  });

  it('no hold on the picker: it closes by itself while the page stays silent', async () => {
    const { picker, timers } = await starting();
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    // No `settled` at all: the deadline alone ends it, and a new pick can open.
    timers.fire();
    expect(picker.phase).toBe('idle');
    const next: Promise<PickResult> = picker.pick({ audio: false });
    expect(picker.phase).toBe('listing');
    picker.cancel();
    expect(await next).toEqual({ ok: false, reason: 'cancelled' });
  });
});

describe('what the picker window can do out of turn', () => {
  it('chooses nothing while starting or failed, and cannot choose again while starting', async () => {
    const parts = await starting();
    parts.window.choose({ ...SCREEN_CHOICE, sourceId: WINDOW.id });
    expect(await parts.window.events?.again()).toBeNull();
    expect(parts.picker.phase).toBe('starting');
    expect(capture(parts.gate)?.source.id).toBe(SCREEN.id);
    const shown = await failed();
    shown.window.choose(SCREEN_CHOICE);
    expect(shown.gate.waiting()).toBe(false);
    expect(shown.picker.phase).toBe('failed');
  });

  it("ignores a closed picker's events in the next pick", async () => {
    const { picker, window } = pickerSetup();
    const first = picker.pick({ audio: false });
    await opened(window);
    const stale = window.events;
    window.closeByPerson();
    await first;
    const second = picker.pick({ audio: false });
    await vi.waitFor(() => expect(window.opened).toHaveBeenCalledTimes(2));
    stale?.choose(SCREEN_CHOICE);
    stale?.closed();
    expect(picker.phase).toBe('choosing');
    window.choose(SCREEN_CHOICE);
    expect(await second).toMatchObject({ ok: true });
  });

  it('closes when the person cancels while the sources are listed anew', async () => {
    const { window, ports, next } = await failed();
    let list: (sources: never[]) => void = () => undefined;
    ports.sources.mockReturnValueOnce(new Promise((resolve) => (list = resolve)));
    const again = window.events?.again();
    window.choose(null);
    list([]);
    expect(await again).toBeNull();
    expect(await next).toEqual({ ok: false, reason: 'cancelled' });
  });
});
