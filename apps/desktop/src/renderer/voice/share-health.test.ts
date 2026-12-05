import { fc, test } from '@fast-check/vitest';
import { describe, expect, it } from 'vitest';

import {
  APPEAR_SAMPLES,
  CLEAR_SAMPLES,
  type ShareStrain,
  STRAIN_ORDER,
  StrainNote,
  strainsOf,
} from './share-health';

const outbound = (fields: Record<string, unknown>) => [
  { type: 'candidate-pair', nominated: true, state: 'succeeded' },
  { type: 'outbound-rtp', kind: 'video', ...fields },
];

describe('what strains a share', () => {
  it('reads the hardware flag, and falls back to the encoder’s name without it', () => {
    expect(strainsOf(outbound({ powerEfficientEncoder: false }))).toEqual(['software']);
    expect(
      strainsOf(outbound({ powerEfficientEncoder: true, encoderImplementation: 'OpenH264' })),
    ).toEqual([]);
    expect(strainsOf(outbound({ encoderImplementation: 'OpenH264' }))).toEqual(['software']);
    expect(
      strainsOf(outbound({ encoderImplementation: 'SimulcastEncoderAdapter (libvpx, libvpx)' })),
    ).toEqual(['software']);
    expect(
      strainsOf(outbound({ encoderImplementation: 'MediaFoundationVideoEncodeAccelerator' })),
    ).toEqual([]);
    expect(strainsOf(outbound({}))).toEqual([]);
  });

  it('names the processor or the connection holding the quality back, and nothing else', () => {
    const limited = (qualityLimitationReason: string) =>
      strainsOf(outbound({ qualityLimitationReason, powerEfficientEncoder: true }));
    expect(limited('cpu')).toEqual(['cpu']);
    expect(limited('bandwidth')).toEqual(['bandwidth']);
    expect(limited('other')).toEqual([]);
    expect(limited('none')).toEqual([]);
    expect(
      strainsOf(outbound({ powerEfficientEncoder: false, qualityLimitationReason: 'cpu' })),
    ).toEqual(['software', 'cpu']);
  });

  it('says nothing without the video sent', () => {
    expect(
      strainsOf([{ type: 'outbound-rtp', kind: 'audio', powerEfficientEncoder: false }]),
    ).toEqual([]);
    expect(strainsOf([null, 'noise'])).toEqual([]);
  });
});

/** The note after each of `samples`, in turn. */
function notes(samples: readonly (readonly ShareStrain[])[]) {
  const note = new StrainNote();
  return samples.map((sample) => note.next(sample));
}

const repeat = <T>(value: T, times: number): T[] => Array.from({ length: times }, () => value);

describe('the note on a share', () => {
  it('shows a strain once it has held for a while, and takes it down once gone for a while', () => {
    const held = notes([...repeat(['cpu'] as const, APPEAR_SAMPLES), ...repeat([], CLEAR_SAMPLES)]);
    expect(held.slice(0, APPEAR_SAMPLES - 1)).toEqual(repeat(undefined, APPEAR_SAMPLES - 1));
    expect(held[APPEAR_SAMPLES - 1]).toBe('cpu');
    expect(held.at(-2)).toBe('cpu');
    expect(held.at(-1)).toBeUndefined();
  });

  it('never shows a strain that comes and goes', () => {
    const flicker = Array.from({ length: 40 }, (_, index) =>
      index % APPEAR_SAMPLES === 0 ? [] : (['bandwidth'] as const),
    );
    expect(notes(flicker).every((note) => note === undefined)).toBe(true);
  });

  it('shows the connection over the encoder, and the encoder over a busy processor', () => {
    expect(STRAIN_ORDER).toEqual(['bandwidth', 'software', 'cpu']);
    const both = notes(repeat(['software', 'cpu'] as const, APPEAR_SAMPLES));
    expect(both.at(-1)).toBe('software');
  });

  const sample = fc.subarray([...STRAIN_ORDER]);

  test.prop([fc.array(sample, { maxLength: 60 })])(
    'changes only after a strain held, or was gone, for the samples it needs',
    (samples) => {
      const shown = notes(samples);
      shown.forEach((note, index) => {
        const before = index === 0 ? undefined : shown[index - 1];
        if (note === before) {
          return;
        }
        const appeared =
          note !== undefined &&
          index + 1 >= APPEAR_SAMPLES &&
          samples.slice(index + 1 - APPEAR_SAMPLES, index + 1).every((s) => s.includes(note));
        const cleared =
          before !== undefined &&
          index + 1 >= CLEAR_SAMPLES &&
          samples.slice(index + 1 - CLEAR_SAMPLES, index + 1).every((s) => !s.includes(before));
        expect(appeared || cleared).toBe(true);
      });
    },
  );

  test.prop([fc.array(sample, { maxLength: 30 }), sample])(
    'settles on the first strain, in order, of what has held long enough',
    (before, steady) => {
      const runs = Math.max(APPEAR_SAMPLES, CLEAR_SAMPLES);
      const shown = notes([...before, ...repeat(steady, runs)]);
      expect(shown.at(-1)).toBe(STRAIN_ORDER.find((strain) => steady.includes(strain)));
    },
  );
});
