import { fc, test } from '@fast-check/vitest';
import { describe, expect, it } from 'vitest';

import { isSystemEntry, resolveDevice } from './devices';

const headset = { deviceId: 'a1', label: 'USB Headset' };
const webcam = { deviceId: 'c9', label: 'Webcam' };
const systemDefault = { deviceId: 'default', label: 'Default - USB Headset' };

describe('resolveDevice', () => {
  it('follows the system when "System default" is chosen', () => {
    expect(resolveDevice(null, [headset])).toEqual({ via: 'default' });
  });

  it('finds the chosen device by id, then by label when its id changed', () => {
    expect(resolveDevice({ id: 'a1', label: 'USB Headset' }, [webcam, headset])).toEqual({
      via: 'id',
      device: headset,
    });
    const moved = { deviceId: 'a2', label: 'USB Headset' };
    expect(resolveDevice({ id: 'a1', label: 'USB Headset' }, [moved])).toEqual({
      via: 'label',
      device: moved,
    });
  });

  it('does not guess between two devices with the remembered label', () => {
    const twins = [
      { deviceId: 'a2', label: 'USB Headset' },
      { deviceId: 'a3', label: 'USB Headset' },
    ];
    expect(resolveDevice({ id: 'a1', label: 'USB Headset' }, twins)).toMatchObject({
      via: 'missing',
    });
  });

  it('falls back to the system default when the device is gone, remembering it', () => {
    const remembered = { id: 'a1', label: 'USB Headset' };
    expect(resolveDevice(remembered, [webcam, systemDefault])).toEqual({
      via: 'missing',
      remembered,
    });
    expect(resolveDevice({ id: 'x', label: '' }, [{ deviceId: 'y', label: '' }])).toMatchObject({
      via: 'missing',
    });
  });

  it('never takes Chromium’s default or communications entries for a chosen device', () => {
    expect(
      resolveDevice({ id: 'default', label: 'Default - USB Headset' }, [systemDefault]),
    ).toMatchObject({
      via: 'missing',
    });
    expect(isSystemEntry({ deviceId: 'communications', label: '' })).toBe(true);
  });

  test.prop([
    fc.option(fc.record({ id: fc.string(), label: fc.string() }), { nil: null }),
    fc.array(fc.record({ deviceId: fc.string(), label: fc.string() })),
  ])('only ever picks a listed device that is not a system entry', (choice, available) => {
    const resolution = resolveDevice(choice, available);
    if (resolution.via === 'id' || resolution.via === 'label') {
      expect(available).toContain(resolution.device);
      expect(isSystemEntry(resolution.device)).toBe(false);
    }
  });
});
