// What every part of the fake bridge is made of: a spy for each member of a group of the
// bridge's contract (shared/api.ts), and the listeners of one of its events.

import { type Mock, vi } from 'vitest';

import type { DesktopApi } from '../../shared/api';

type Procedure = (...args: never[]) => unknown;

/** The group `Name` of `window.partycast`, every member a spy; it follows the contract. */
export type FakeGroup<Name extends keyof DesktopApi> = {
  [Member in keyof DesktopApi[Name]]: DesktopApi[Name][Member] extends Procedure
    ? Mock<DesktopApi[Name][Member]>
    : never;
};

/**
 * One of the bridge's events: `on` is the spy the page subscribes with, as the preload
 * script does it, and `emit` plays the main process sending the event to every listener.
 */
export function fakeEvent<Listener extends Procedure>() {
  const listeners = new Set<Listener>();
  return {
    on: vi.fn<(listener: Listener) => () => void>((listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    }),
    emit: (...args: Parameters<Listener>) => {
      for (const listener of listeners) {
        listener(...args);
      }
    },
    listeners,
  };
}
