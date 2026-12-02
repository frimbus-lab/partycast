// The share picker's ports for tests (capture/picker.ts): fixed sources, a picker window
// whose page the test drives through the events it was opened with, and timers the test
// fires by hand.

import { expect, vi } from 'vitest';

import type { AppAudioSupport } from '../../shared/app-audio';
import type { CaptureSource, PickerRequest } from '../../shared/capture';
import { DEFAULT_SETTINGS } from '../../shared/settings';
import { CaptureGate } from '../capture/gate';
import { type PickerEvents, type PickerPorts, ScreenPicker } from '../capture/picker';
import { BASE_THEMES } from '../themes/builtins';

export const SCREEN: CaptureSource = {
  id: 'screen:0:0',
  name: 'Entire screen',
  kind: 'screen',
  thumbnail: '',
  icon: '',
};

export const WINDOW: CaptureSource = {
  id: 'window:42:0',
  name: 'Editor',
  kind: 'window',
  thumbnail: '',
  icon: '',
};

/** Timers that run only when the test says. */
export class ManualTimers {
  private next = 0;
  readonly pending = new Map<number, { run: () => void; ms: number }>();

  readonly setTimeout = (run: () => void, ms: number): unknown => {
    this.next += 1;
    this.pending.set(this.next, { run, ms });
    return this.next;
  };

  readonly clearTimeout = (timer: unknown): void => {
    this.pending.delete(timer as number);
  };

  /** Runs every pending timer. */
  fire(): void {
    const due = [...this.pending.values()];
    this.pending.clear();
    for (const { run } of due) {
      run();
    }
  }
}

/** The picker window as a fake: what it was opened with, shown, and whether it is open. */
export class FakePickerWindow {
  request: PickerRequest | undefined;
  events: PickerEvents | undefined;
  open = false;
  readonly opened = vi.fn<(request: PickerRequest, events: PickerEvents) => void>();
  readonly progress = vi.fn<PickerPorts['window']['progress']>();
  readonly closes = vi.fn();

  readonly port: PickerPorts['window'] = {
    open: (request, events) => {
      this.request = request;
      this.events = events;
      this.open = true;
      this.opened(request, events);
    },
    progress: (progress) => this.progress(progress),
    close: () => {
      this.open = false;
      this.closes();
    },
  };

  /** The page answers, as Go live, Cancel or Escape do. */
  choose(answer: unknown): void {
    this.page().choose(answer);
  }

  /** The person closes the window, or its page crashes. */
  closeByPerson(): void {
    this.open = false;
    this.page().closed();
  }

  private page(): PickerEvents {
    if (!this.events) {
      throw new Error('The picker was never opened');
    }
    return this.events;
  }
}

export interface PickerSetup {
  readonly systemAudio?: boolean;
  readonly appAudio?: AppAudioSupport;
}

/** A picker over a fresh gate, with a clock the test moves. */
export function pickerSetup(options: PickerSetup = {}) {
  let now = 1_000;
  const clock = { advance: (ms: number) => (now += ms) };
  const gate = new CaptureGate(() => now);
  const window = new FakePickerWindow();
  const timers = new ManualTimers();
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
    window: window.port,
    abandoned: vi.fn<PickerPorts['abandoned']>(),
    timers,
  };
  return { gate, ports, clock, window, timers, picker: new ScreenPicker(ports, gate) };
}

/** Waits until the picker window opens, as `pick` lists the sources first. */
export async function opened(window: FakePickerWindow): Promise<PickerRequest> {
  await vi.waitFor(() => expect(window.open).toBe(true));
  if (!window.request) {
    throw new Error('The picker opened without a request');
  }
  return window.request;
}

/** Captures the gate's choice as Electron does: one permission, then one display-media answer. */
export function capture(gate: CaptureGate) {
  return gate.grant(['video']) ? gate.take() : undefined;
}
