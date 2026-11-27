import { describe, expect, it, vi } from 'vitest';

import { StandingFrames } from './standing';

describe('StandingFrames', () => {
  it('sends each change, resends all after ready, and forgets voice once out', () => {
    const send = vi.fn();
    const standing = new StandingFrames(send);
    standing.status('idle');
    standing.voice({ selfMute: true, selfDeaf: false });
    expect(send.mock.calls.map(([frame]) => frame.type)).toEqual(['status', 'voice']);
    send.mockClear();
    standing.resend();
    expect(send.mock.calls.map(([frame]) => frame)).toEqual([
      { type: 'status', status: 'idle' },
      { type: 'voice', selfMute: true, selfDeaf: false },
    ]);
    send.mockClear();
    standing.voice(undefined);
    standing.resend();
    expect(send.mock.calls.map(([frame]) => frame)).toEqual([{ type: 'status', status: 'idle' }]);
  });
});
