import { fc, test } from '@fast-check/vitest';
import { describe, expect, it } from 'vitest';

import { DEFAULT_SETTINGS, MAX_VOLUMES, volumeKey } from '../../shared/settings';
import { createTranslator } from '../i18n/translate';
import { roomDevices } from './devices';
import { keyLabel } from './keys';
import { gainsOn, volumeOf, withVolume } from './volumes';

const FINGERPRINT = 'pc1-kzdvvj2umnduyauf35o36k6kw462mujv';

describe('volumes', () => {
  it('stores volumes other than 100%, rounded and within 0% to 200%', () => {
    const key = volumeKey(FINGERPRINT, 7);
    expect(withVolume({}, key, 151.4)).toEqual({ [key]: 151 });
    expect(withVolume({}, key, 999)).toEqual({ [key]: 200 });
    expect(withVolume({}, key, -3)).toEqual({ [key]: 0 });
    expect(withVolume({ [key]: 50 }, key, 100)).toEqual({});
    const voice = { ...DEFAULT_SETTINGS.voice, volumes: { [key]: 50, 'pc1-other/7': 10 } };
    expect(volumeOf(voice, FINGERPRINT, 7)).toBe(50);
    expect(volumeOf(voice, FINGERPRINT, 8)).toBe(100);
    expect(gainsOn(voice, FINGERPRINT)).toEqual([['7', 0.5]]);
  });

  test.prop([fc.array(fc.integer({ min: 1, max: 5000 }), { maxLength: 700 })])(
    'never keeps more than the limit, and always the latest',
    (ids) => {
      let volumes: Record<string, number> = {};
      for (const id of ids) {
        volumes = withVolume(volumes, volumeKey(FINGERPRINT, id), 50);
      }
      expect(Object.keys(volumes).length).toBeLessThanOrEqual(MAX_VOLUMES);
      const last = ids.at(-1);
      if (last !== undefined) {
        expect(volumes[volumeKey(FINGERPRINT, last)]).toBe(50);
      }
    },
  );
});

describe('roomDevices', () => {
  it('uses the chosen devices when connected, and the system default otherwise', () => {
    const settings = {
      ...DEFAULT_SETTINGS,
      devices: {
        microphone: { id: 'old-id', label: 'Headset' },
        speaker: { id: 'gone', label: 'Gone' },
        camera: null,
      },
    };
    const listed = [
      { kind: 'microphone' as const, deviceId: 'new-id', label: 'Headset' },
      { kind: 'speaker' as const, deviceId: 's1', label: 'Desk' },
    ];
    expect(roomDevices(settings, listed)).toEqual({ microphone: 'new-id', speaker: 'default' });
    expect(roomDevices(DEFAULT_SETTINGS, listed)).toEqual({
      microphone: 'default',
      speaker: 'default',
    });
  });
});

describe('keyLabel', () => {
  it('names keys as people see them', () => {
    const { t } = createTranslator('en');
    expect(keyLabel(t, 'KeyV')).toBe('V');
    expect(keyLabel(t, 'Digit4')).toBe('4');
    expect(keyLabel(t, 'Backquote')).toBe('`');
    expect(keyLabel(t, 'ControlRight')).toBe('Right Ctrl');
    expect(keyLabel(t, 'F8')).toBe('F8');
    expect(keyLabel(createTranslator('pt-BR').t, 'Space')).toBe('Espaço');
  });
});
