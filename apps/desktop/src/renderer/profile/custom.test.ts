import { build } from '@partycast/testing';
import { describe, expect, it } from 'vitest';

import { DEFAULT_SETTINGS } from '../../shared/settings';
import { SettingsClient } from '../settings/settings-client';
import { fakeBridge } from '../test-support/bridge';
import { ORIGIN } from '../test-support/render';
import { firstSight, followsDefault, setFollows } from './custom';

const profile = (nickname: string) => ({ ...DEFAULT_SETTINGS.profile, nickname });

describe('which profile a server shows', () => {
  it('is its own until the person makes it follow the default, which is then sent anew', async () => {
    const settings = new SettingsClient(fakeBridge().settings);
    await settings.load();
    expect(followsDefault(settings.get().profile, ORIGIN)).toBe(false);
    await setFollows(settings, ORIGIN, true);
    expect(settings.get().profile.servers).toEqual({ [ORIGIN]: { follows: true, sent: null } });
    expect(followsDefault(settings.get().profile, ORIGIN)).toBe(true);
    await setFollows(settings, ORIGIN, false);
    expect(settings.get().profile.servers).toEqual({ [ORIGIN]: { follows: false } });
  });

  it('follows the default at first sight only if it shows the default nickname', () => {
    const ana = build('Member', { nickname: 'Ana' });
    expect(firstSight(profile('Ana'), ana)).toEqual({
      follows: true,
      sent: { nickname: 'Ana', picture: null },
    });
    expect(firstSight(profile('Bia'), ana)).toEqual({ follows: false });
    expect(firstSight(profile(''), build('Member', { nickname: '' }))).toEqual({ follows: false });
  });
});
