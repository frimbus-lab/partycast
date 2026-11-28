import { describe, expect, it, vi } from 'vitest';

import { NO_MEDIA } from '../shared/updates';
import { MediaActivityStore } from './activity';

describe('live media', () => {
  it('starts with nothing live, and keeps each report', () => {
    const store = new MediaActivityStore();
    const listener = vi.fn();
    store.subscribe(listener);
    expect(store.get()).toEqual(NO_MEDIA);
    expect(store.busy()).toBe(false);
    store.report({ ...NO_MEDIA, voice: true, muted: true });
    expect(store.busy()).toBe(true);
    expect(listener).toHaveBeenCalledWith({ ...NO_MEDIA, voice: true, muted: true });
    store.reset();
    expect(store.get()).toEqual(NO_MEDIA);
  });

  it.each([
    ['nothing', undefined],
    ['a field missing', { voice: true }],
    ['a field that is not a boolean', { ...NO_MEDIA, screen: 'yes' }],
    ['an extra field', { ...NO_MEDIA, extra: true }],
    ['an array', [true]],
  ])('refuses %s', (_name, value) => {
    const store = new MediaActivityStore();
    expect(() => store.report(value)).toThrow(TypeError);
    expect(store.get()).toEqual(NO_MEDIA);
  });

  it('stops telling a listener that unsubscribed', () => {
    const store = new MediaActivityStore();
    const listener = vi.fn();
    store.subscribe(listener)();
    store.report({ ...NO_MEDIA, camera: true });
    expect(listener).not.toHaveBeenCalled();
  });
});
