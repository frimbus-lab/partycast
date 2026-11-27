import { describe, expect, it } from 'vitest';

import { AttemptGate } from './attempts';

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('AttemptGate', () => {
  it('lets a limited number through at once, the rest in order as slots free', async () => {
    const gate = new AttemptGate(2);
    const granted: number[] = [];
    const releases = [1, 2, 3, 4].map((n) =>
      gate.acquire().then((release) => {
        granted.push(n);
        return release;
      }),
    );
    await tick();
    expect(granted).toEqual([1, 2]);
    const first = await releases[0];
    first?.();
    first?.();
    await tick();
    expect(granted).toEqual([1, 2, 3]);
  });
});
