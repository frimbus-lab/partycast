import { describe, expect, it, vi } from 'vitest';

import { NO_MEDIA } from '../shared/updates';
import { MediaActivityStore } from './activity';
import { KeepAwake, type PowerSaveBlocker } from './keep-awake';

/** A blocker that hands out ids and remembers which are held. */
function fakeBlocker() {
  const held = new Set<number>();
  let next = 1;
  const power: PowerSaveBlocker = {
    start: vi.fn(() => {
      held.add(next);
      return next++;
    }),
    stop: vi.fn((id: number) => {
      held.delete(id);
    }),
  };
  return { power, held };
}

/** Live media reported to the store a KeepAwake follows, as in the main process. */
function following() {
  const { power, held } = fakeBlocker();
  const activity = new MediaActivityStore();
  activity.subscribe(new KeepAwake(power).follow);
  return { power, held, activity };
}

describe('keeping the display awake', () => {
  it('holds it once while sharing, and lets it go when the share stops', () => {
    const { power, held, activity } = following();
    activity.report({ ...NO_MEDIA, voice: true, screen: true });
    activity.report({ ...NO_MEDIA, voice: true, screen: true, muted: true });
    expect(power.start).toHaveBeenCalledTimes(1);
    expect(power.start).toHaveBeenCalledWith('prevent-display-sleep');
    expect(held.size).toBe(1);
    activity.report({ ...NO_MEDIA, voice: true });
    expect(held.size).toBe(0);
  });

  it('holds it while watching, through sharing too, until neither', () => {
    const { power, held, activity } = following();
    activity.report({ ...NO_MEDIA, voice: true, watching: true });
    activity.report({ ...NO_MEDIA, voice: true, watching: true, screen: true });
    activity.report({ ...NO_MEDIA, voice: true, screen: true });
    expect(power.start).toHaveBeenCalledTimes(1);
    expect(held.size).toBe(1);
    activity.report({ ...NO_MEDIA, voice: true });
    expect(held.size).toBe(0);
  });

  it('lets it go when the page is gone, and holds nothing for voice alone', () => {
    const { power, held, activity } = following();
    activity.report({ ...NO_MEDIA, voice: true, microphone: true, camera: true });
    expect(power.start).not.toHaveBeenCalled();
    activity.report({ ...NO_MEDIA, voice: true, screen: true });
    activity.reset();
    expect(held.size).toBe(0);
    expect(power.stop).toHaveBeenCalledTimes(1);
  });
});
