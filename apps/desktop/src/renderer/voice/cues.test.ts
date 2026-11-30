import { describe, expect, it } from 'vitest';

import { CUE_TONES, type CueState, cuesFor, OUT_OF_VOICE } from './cues';

const inLounge = (change: Partial<CueState> = {}): CueState => ({
  channel: 'https://amigos.example/5',
  muted: false,
  deafened: false,
  others: new Set([2]),
  ...change,
});

describe('the cues for a change of voice', () => {
  it('chimes joining and leaving, and nothing else with them', () => {
    expect(cuesFor(OUT_OF_VOICE, inLounge())).toEqual(['join']);
    expect(cuesFor(inLounge(), OUT_OF_VOICE)).toEqual(['leave']);
    expect(cuesFor(inLounge(), inLounge({ channel: 'https://amigos.example/6' }))).toEqual([
      'join',
    ]);
    expect(cuesFor(OUT_OF_VOICE, OUT_OF_VOICE)).toEqual([]);
  });

  it('chimes muting and unmuting, and others arriving and departing', () => {
    expect(cuesFor(inLounge(), inLounge({ muted: true }))).toEqual(['mute']);
    expect(cuesFor(inLounge({ muted: true }), inLounge())).toEqual(['unmute']);
    expect(cuesFor(inLounge(), inLounge({ others: new Set([2, 3]) }))).toEqual(['arrive']);
    expect(cuesFor(inLounge(), inLounge({ others: new Set() }))).toEqual(['depart']);
    expect(cuesFor(inLounge(), inLounge({ others: new Set([3]) }))).toEqual(['arrive', 'depart']);
    expect(cuesFor(inLounge(), inLounge())).toEqual([]);
  });

  it('stays quiet while deafened, and chimes undeafening as unmuting', () => {
    const deaf = inLounge({ muted: true, deafened: true });
    expect(cuesFor(inLounge(), deaf)).toEqual([]);
    expect(cuesFor(deaf, { ...deaf, others: new Set() })).toEqual([]);
    expect(cuesFor(deaf, OUT_OF_VOICE)).toEqual(['leave']);
    expect(cuesFor(deaf, inLounge())).toEqual(['unmute']);
  });

  it('has short tones for every cue, rising in and falling out', () => {
    for (const tones of Object.values(CUE_TONES)) {
      expect(tones.reduce((total, tone) => total + tone.duration, 0)).toBeLessThan(0.25);
    }
    const rises = (cue: keyof typeof CUE_TONES) =>
      (CUE_TONES[cue].at(-1)?.frequency ?? 0) > (CUE_TONES[cue][0]?.frequency ?? 0);
    expect(['join', 'arrive', 'unmute'].every((cue) => rises(cue as never))).toBe(true);
    expect(['leave', 'depart', 'mute'].some((cue) => rises(cue as never))).toBe(false);
  });
});
