import { describe, expect, it } from 'vitest';

import {
  IDLE_AFTER_SECONDS,
  IdleMonitor,
  type IdleSource,
  type PowerEvent,
  RETURN_POLL_MS,
} from './idle';

/** A system whose input and timers move only when the test says so. */
class FakeSystem implements IdleSource {
  now = 0;
  lastInput = 0;
  private powerListener: (event: PowerEvent) => void = () => undefined;
  private timers = new Map<number, { at: number; callback: () => void }>();
  private nextHandle = 1;

  idleSeconds = () => Math.floor((this.now - this.lastInput) / 1000);
  onPower = (listener: (event: PowerEvent) => void) => {
    this.powerListener = listener;
  };
  readonly timerPort = {
    setTimeout: (callback: () => void, ms: number) => {
      const handle = this.nextHandle++;
      this.timers.set(handle, { at: this.now + ms, callback });
      return handle;
    },
    clearTimeout: (handle: unknown) => {
      this.timers.delete(handle as number);
    },
  };

  get pendingTimers(): number {
    return this.timers.size;
  }

  /** Moves time forward, running each timer that falls due, in order. */
  advance(ms: number): void {
    const end = this.now + ms;
    for (;;) {
      const due = [...this.timers.entries()]
        .filter(([, timer]) => timer.at <= end)
        .sort(([, a], [, b]) => a.at - b.at)[0];
      if (!due) {
        break;
      }
      this.timers.delete(due[0]);
      this.now = due[1].at;
      due[1].callback();
    }
    this.now = end;
  }

  input(): void {
    this.lastInput = this.now;
  }

  power(event: PowerEvent): void {
    this.powerListener(event);
  }
}

function monitor() {
  const system = new FakeSystem();
  const changes: string[] = [];
  const idle = new IdleMonitor(system, system.timerPort, (status) => changes.push(status));
  return { system, changes, idle };
}

describe('IdleMonitor', () => {
  it('turns idle exactly when the threshold passes without input', () => {
    const { system, changes, idle } = monitor();
    idle.start();
    expect(idle.status).toBe('online');
    system.advance(IDLE_AFTER_SECONDS * 1000 - 1000);
    expect(changes).toEqual([]);
    system.advance(1000);
    expect(changes).toEqual(['idle']);
    expect(idle.status).toBe('idle');
  });

  it('waits again from the latest input instead of polling while online', () => {
    const { system, changes, idle } = monitor();
    idle.start();
    system.advance(200_000);
    system.input();
    system.advance(299_000);
    expect(changes).toEqual([]);
    expect(system.pendingTimers).toBe(1);
    system.advance(201_000);
    expect(changes).toEqual(['idle']);
  });

  it('notices the person’s return within the poll interval', () => {
    const { system, changes, idle } = monitor();
    idle.start();
    system.advance(IDLE_AFTER_SECONDS * 1000 + 60_000);
    system.input();
    system.advance(RETURN_POLL_MS);
    expect(changes).toEqual(['idle', 'online']);
  });

  it('is idle at once when the screen locks or the system suspends, until it returns', () => {
    const { system, changes, idle } = monitor();
    idle.start();
    system.advance(10_000);
    system.power('lock');
    expect(changes).toEqual(['idle']);
    system.advance(60_000);
    system.input();
    system.advance(RETURN_POLL_MS);
    expect(idle.status).toBe('idle');
    system.power('unlock');
    expect(changes).toEqual(['idle', 'online']);
    system.power('suspend');
    system.power('resume');
    expect(changes).toEqual(['idle', 'online', 'idle', 'online']);
  });

  it('stays idle when the system resumes while the screen is still locked', () => {
    const { system, changes, idle } = monitor();
    idle.start();
    system.power('lock');
    system.power('suspend');
    system.power('resume');
    system.input();
    system.advance(RETURN_POLL_MS);
    expect(idle.status).toBe('idle');
    system.power('unlock');
    expect(changes).toEqual(['idle', 'online']);
  });

  it('starts once, and stops checking when stopped', () => {
    const { system, changes, idle } = monitor();
    idle.start();
    idle.start();
    expect(system.pendingTimers).toBe(1);
    idle.stop();
    expect(system.pendingTimers).toBe(0);
    system.power('lock');
    system.advance(IDLE_AFTER_SECONDS * 2000);
    expect(changes).toEqual([]);
  });
});
