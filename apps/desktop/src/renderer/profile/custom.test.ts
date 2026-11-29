import { build } from '@partycast/testing';
import { describe, expect, it } from 'vitest';

import { DEFAULT_SETTINGS, type ProfileField } from '../../shared/settings';
import { SettingsClient } from '../settings/settings-client';
import { fakeBridge } from '../test-support/bridge';
import { withLost } from '../test-support/profile';
import { ORIGIN } from '../test-support/render';
import { firstSight, forgetServers, isCustom, rememberJoin, setCustom, undoCustom } from './custom';

const profile = (nickname: string) => ({ ...DEFAULT_SETTINGS.profile, nickname });

async function settingsWith(nickname: string) {
  return (await joining(nickname)).settings;
}

/** The settings, with `unconfirmed` lost, and the ports joining records a server through. */
async function joining(nickname: string, unconfirmed: readonly ProfileField[] = []) {
  const bridge = fakeBridge();
  const settings = new SettingsClient(bridge.settings);
  await settings.load();
  await bridge.profile.setNickname(nickname);
  bridge.profile.setNickname.mockClear();
  bridge.changeSettings(withLost(await bridge.settings.get(), unconfirmed));
  await new Promise((resolve) => setTimeout(resolve, 0));
  return { settings, ports: { settings, profile: bridge.profile }, bridge };
}

const session = (nickname: string) => ({
  server: { origin: ORIGIN, fingerprint: 'pc1-x', name: 'Os Amigos', addedAt: 0 },
  token: 't',
  expiresAt: 2 ** 40,
  member: build('Member', { nickname }),
  media: [],
});

describe('a server’s own fields', () => {
  it('are set and reset one by one, and a reset field is sent the default anew', async () => {
    const settings = await settingsWith('Ana');
    const servers = () => settings.get().profile.servers;
    await setCustom(settings, ORIGIN, 'nickname', true);
    await setCustom(settings, ORIGIN, 'picture', true);
    expect(servers()[ORIGIN]).toEqual({ custom: ['nickname', 'picture'], sent: {} });
    expect(isCustom(settings.get().profile, ORIGIN, 'picture')).toBe(true);
    await settings.changeFrom(({ profile }) => ({
      profile: {
        ...profile,
        servers: { [ORIGIN]: { custom: ['picture'], sent: { nickname: 'Ana' } } },
      },
    }));
    await setCustom(settings, ORIGIN, 'picture', false);
    expect(servers()[ORIGIN]).toEqual({ custom: [], sent: { nickname: 'Ana' } });
    // Set for the server, then let follow again because the server did not take the
    // value: what the server was sent of the default still stands.
    await setCustom(settings, ORIGIN, 'nickname', true);
    expect(servers()[ORIGIN]).toEqual({ custom: ['nickname'], sent: { nickname: 'Ana' } });
    await undoCustom(settings, ORIGIN, 'nickname');
    expect(servers()[ORIGIN]).toEqual({ custom: [], sent: { nickname: 'Ana' } });
    await setCustom(settings, ORIGIN, 'nickname', true);
    await setCustom(settings, ORIGIN, 'nickname', false);
    expect(servers()[ORIGIN]).toEqual({ custom: [], sent: {} });
    expect(isCustom(settings.get().profile, 'https://unseen.example', 'nickname')).toBe(true);
  });

  it('are, for a server joined before, what it shows that the person chose', () => {
    const { avatar: _, ...ana } = build('Member', { nickname: 'Ana' });
    expect(firstSight(profile('Ana'), ana)).toEqual({ custom: [], sent: { nickname: 'Ana' } });
    expect(firstSight(profile('Bia'), ana)).toEqual({ custom: ['nickname'], sent: {} });
    expect(firstSight(profile(''), ana)).toEqual({ custom: ['nickname'], sent: {} });
    // A picture the server shows is never replaced, whatever the default is.
    const pictured = { ...ana, avatar: 'a'.repeat(64) };
    expect(firstSight(profile('Ana'), pictured)).toEqual({
      custom: ['picture'],
      sent: { nickname: 'Ana' },
    });
  });
});

describe('joining', () => {
  const typed = { typedNickname: true, makeDefault: false } as const;
  const keep = { typedNickname: true, makeDefault: true } as const;

  it('records the fields filled in as the server’s own, and the default it joined with', async () => {
    const { settings, ports } = await joining('Ana');
    const left = { typedNickname: false, makeDefault: false, picture: new Uint8Array([1]) };
    await rememberJoin(ports, session('Ana'), left);
    expect(settings.get().profile.servers[ORIGIN]).toEqual({
      custom: ['picture'],
      sent: { nickname: 'Ana' },
    });
    await rememberJoin(ports, session('Bia'), typed);
    expect(settings.get().profile.servers[ORIGIN]).toEqual({ custom: ['nickname'], sent: {} });
  });

  it('lets a typed nickname that is the default follow the default', async () => {
    const { settings, ports } = await joining('Ana');
    await rememberJoin(ports, session('Ana'), typed);
    expect(settings.get().profile.servers[ORIGIN]).toEqual({
      custom: [],
      sent: { nickname: 'Ana' },
    });
  });

  it('keeps a typed nickname as the default only while there is still none', async () => {
    const { settings, ports } = await joining('');
    await rememberJoin(ports, session('Caio'), keep);
    expect(settings.get().profile).toMatchObject({
      nickname: 'Caio',
      servers: { [ORIGIN]: { custom: [], sent: { nickname: 'Caio' } } },
    });
    await rememberJoin(ports, session('Bia'), keep);
    expect(settings.get().profile).toMatchObject({
      nickname: 'Caio',
      servers: { [ORIGIN]: { custom: ['nickname'], sent: {} } },
    });
  });

  it('confirms a lost nickname it keeps as the default, and no other field', async () => {
    const { settings, ports } = await joining('', ['nickname', 'picture']);
    await rememberJoin(ports, session('Caio'), keep);
    expect(settings.get().profile).toMatchObject({ nickname: 'Caio', unconfirmed: ['picture'] });
  });

  it('takes a typed nickname as the server’s own while the default one is lost', async () => {
    const { settings, ports, bridge } = await joining('Ana', ['nickname']);
    await rememberJoin(ports, session('Ana'), typed);
    expect(settings.get().profile.servers[ORIGIN]).toEqual({ custom: ['nickname'], sent: {} });
    expect(bridge.profile.setNickname).not.toHaveBeenCalled();
  });
});

describe('a server without a record', () => {
  it('keeps every other field as it is when one is set', async () => {
    const settings = await settingsWith('Ana');
    await setCustom(settings, ORIGIN, 'picture', false);
    expect(settings.get().profile.servers[ORIGIN]).toEqual({ custom: ['nickname'], sent: {} });
  });

  it('is forgotten with the server', async () => {
    const settings = await settingsWith('Ana');
    await setCustom(settings, ORIGIN, 'picture', true);
    await setCustom(settings, 'https://kept.example', 'picture', true);
    const layout = { membersHidden: [ORIGIN, 'https://kept.example'] };
    await settings.change({ layout });
    await forgetServers(settings, [ORIGIN]);
    expect(Object.keys(settings.get().profile.servers)).toEqual(['https://kept.example']);
    expect(settings.get().layout.membersHidden).toEqual(['https://kept.example']);
  });
});
