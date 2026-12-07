import { build } from '@partycast/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { tick, watchLinkOf } from '../../test-support/voice-session';
import { ALL, liveLink, SOUND, sharing, VIDEO, withLiveLink } from '../../test-support/watch-link';
import { MODEST_VIDEO } from './watch-encoding';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('creating a watch link', () => {
  it('publishes a modest copy of the share into its own room, and shows the link', async () => {
    const made = watchLinkOf();
    const voice = await sharing();
    voice.server.createWatchLink.mockResolvedValue({ ok: true, value: made });
    await voice.session.watchLink.create();
    const watch = voice.watchRooms.last;
    expect(watch.connect).toHaveBeenCalledWith('https://amigos.example.com', made.publish.token);
    expect(watch.publishShare).toHaveBeenCalledWith(VIDEO, MODEST_VIDEO);
    expect(liveLink(voice.session.watchLink)).toMatchObject({
      id: made.id,
      url: `https://amigos.example.com/watch#${made.code}`,
      maxGuests: made.maxGuests,
      guests: [],
      reconnecting: false,
    });
    // The share in voice is left as it was.
    expect(voice.room.setScreenShare).toHaveBeenCalledTimes(1);
    expect(voice.room.setShareBitrate).not.toHaveBeenCalled();
  });

  it('sends the share’s own quality when the member asks for it', async () => {
    const voice = await sharing();
    voice.session.watchLink.choose({ fullQuality: true });
    await voice.session.watchLink.create();
    await tick();
    expect(voice.watchRooms.last.publishShare).toHaveBeenCalledWith(VIDEO, {
      width: 1920,
      height: 1080,
      frameRate: 60,
      bitrate: 8_000_000,
    });
  });

  it('is created only while the member shares', async () => {
    const voice = await sharing();
    await voice.session.stopSharing();
    await voice.session.watchLink.create();
    expect(voice.server.createWatchLink).not.toHaveBeenCalled();
    expect(voice.session.watchLink.getView().link.state).toBe('off');
  });

  it('says why the server refused, and makes no room', async () => {
    const voice = await sharing();
    voice.server.createWatchLink.mockResolvedValue({ ok: false, reason: 'not_sharing' });
    await voice.session.watchLink.create();
    expect(voice.session.watchLink.getView().link).toEqual({
      state: 'failed',
      failure: { refused: { reason: 'not_sharing' } },
    });
    expect(voice.watchRooms.made).toEqual([]);
  });

  it.each([
    ['cannot be reached', 'connectResult'],
    ['cannot publish the share', 'publishResult'],
  ] as const)('ends the link when its room %s', async (_case, step) => {
    const voice = await sharing();
    voice.server.createWatchLink.mockResolvedValue({ ok: true, value: watchLinkOf(ALL, 31) });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    voice.watchRooms.prepare = (room) => {
      room[step] = () => Promise.reject(new Error('no'));
    };
    await voice.session.watchLink.create();
    await tick();
    expect(voice.session.watchLink.getView().link).toEqual({
      state: 'failed',
      failure: 'unreachable',
    });
    expect(voice.server.endWatchLink).toHaveBeenCalledWith(31);
    expect(voice.watchRooms.last.disconnect).toHaveBeenCalled();
  });

  it('ends a link the server made after the share stopped, without a room', async () => {
    const voice = await sharing();
    let answer: (value: Awaited<ReturnType<typeof voice.server.createWatchLink>>) => void =
      () => {};
    voice.server.createWatchLink.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    const creating = voice.session.watchLink.create();
    expect(voice.session.watchLink.getView().link.state).toBe('creating');
    await voice.session.stopSharing();
    expect(voice.session.watchLink.getView().link.state).toBe('off');
    answer({ ok: true, value: build('WatchLink', { id: 77 }) });
    await creating;
    expect(voice.server.endWatchLink).toHaveBeenCalledWith(77);
    expect(voice.watchRooms.made).toEqual([]);
  });
});

describe('how a watch link ends', () => {
  /** A live link, and a check that both steps were made: the room left, the server told. */
  async function live(options?: Parameters<typeof withLiveLink>[0]) {
    const voice = await withLiveLink(options);
    const { id } = liveLink(voice.link);
    const bothSteps = () => {
      expect(voice.watch.disconnect).toHaveBeenCalled();
      expect(voice.server.endWatchLink).toHaveBeenCalledWith(id);
    };
    return { ...voice, bothSteps };
  }

  it('stops when the member stops it, and forgets the address', async () => {
    const voice = await live();
    await voice.link.stop();
    voice.bothSteps();
    expect(voice.link.getView().link).toEqual({ state: 'ended', end: 'stopped' });
    expect(JSON.stringify(voice.link.getView())).not.toContain('watch#');
  });

  it('ends quietly when the share stops', async () => {
    const voice = await live();
    await voice.session.stopSharing();
    voice.bothSteps();
    expect(voice.link.getView().link).toEqual({ state: 'off' });
  });

  it('ends when the share’s source goes away', async () => {
    const voice = await live();
    voice.room.events.sharing(false);
    voice.bothSteps();
    expect(voice.link.getView().link.state).toBe('off');
  });

  it('ends, waited for, when the member leaves voice, as when the app quits', async () => {
    const voice = await live();
    let told: () => void = () => {};
    voice.server.endWatchLink.mockReturnValue(
      new Promise((resolve) => (told = () => resolve({ ok: true, value: null }))),
    );
    let left = false;
    const leaving = voice.session.leave().then(() => (left = true));
    await tick();
    expect(left).toBe(false);
    told();
    await leaving;
    voice.bothSteps();
  });

  it('ends when the member joins another channel', async () => {
    const voice = await live();
    await voice.session.join({ ...voice.server, server: { ...voice.server.server } }, 8);
    voice.bothSteps();
  });

  it('ends when voice is lost', async () => {
    const voice = await live();
    voice.room.events.state('disconnected', 'lost');
    await tick();
    voice.bothSteps();
    expect(voice.link.getView().link.state).toBe('off');
  });

  it('stays through a reconnect of voice, as the share does', async () => {
    const voice = await withLiveLink();
    voice.room.events.state('reconnecting');
    voice.room.events.state('connected');
    expect(voice.link.getView().link.state).toBe('live');
    expect(voice.watch.disconnect).not.toHaveBeenCalled();
  });

  it.each([
    ['ended', 'ended'],
    ['lost', 'lost'],
  ] as const)('says so when the room is %s', async (end, shown) => {
    const voice = await live();
    voice.watch.events.ended(end);
    await tick();
    voice.bothSteps();
    expect(voice.link.getView().link).toEqual({ state: 'ended', end: shown });
  });

  it('takes a `404` from the server as already ended, without an error', async () => {
    const voice = await withLiveLink();
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    voice.server.endWatchLink.mockResolvedValue({ ok: false, reason: 'not_found' });
    await voice.link.stop();
    expect(errors).not.toHaveBeenCalled();
  });

  it('says when the server could not be told, which ends the link itself later', async () => {
    const voice = await withLiveLink();
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    voice.server.endWatchLink.mockResolvedValue({ ok: false, reason: 'unreachable' });
    await voice.link.stop();
    expect(errors).toHaveBeenCalledWith('Could not end the watch link: unreachable');
    expect(voice.link.getView().link.state).toBe('ended');
  });

  it('shows a reconnect of its room, and ignores a room that ended', async () => {
    const voice = await withLiveLink();
    voice.watch.events.state('reconnecting');
    expect(liveLink(voice.link).reconnecting).toBe(true);
    voice.watch.events.state('connected');
    expect(liveLink(voice.link).reconnecting).toBe(false);
    await voice.link.stop();
    voice.watch.events.guests([{ identity: 'guest-a', name: 'Ana' }]);
    expect(voice.link.getView().link.state).toBe('ended');
  });

  it('is dismissed back to nothing', async () => {
    const voice = await withLiveLink();
    await voice.link.stop();
    voice.link.dismiss();
    expect(voice.link.getView().link.state).toBe('off');
    voice.link.dismiss();
    expect(voice.link.getView().link.state).toBe('off');
  });
});

describe('who watches', () => {
  it('lists the guests the room reports, also those who came before it was live', async () => {
    const voice = await sharing();
    voice.watchRooms.prepare = (room) => {
      room.connectResult = () => {
        room.events.guests([{ identity: 'guest-early', name: 'Early' }]);
        return Promise.resolve();
      };
    };
    await voice.session.watchLink.create();
    await tick();
    expect(liveLink(voice.session.watchLink).guests).toEqual([
      { identity: 'guest-early', name: 'Early' },
    ]);
    const guests = [
      { identity: 'guest-early', name: 'Early' },
      { identity: 'guest-b', name: '<b>Bruno</b>' },
    ];
    voice.watchRooms.last.events.guests(guests);
    expect(liveLink(voice.session.watchLink).guests).toEqual(guests);
  });
});

describe('the code is a secret', () => {
  it('never reaches a log, however the link lives and ends', async () => {
    const calls: unknown[][] = [];
    for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) {
      vi.spyOn(console, level).mockImplementation((...args: unknown[]) => calls.push(args));
    }
    const code = 'thisisthewatchcodesecret27';
    const voice = await sharing();
    voice.server.createWatchLink.mockResolvedValue({
      ok: true,
      value: build('WatchLink', { code }),
    });
    await voice.session.watchLink.create();
    await tick();
    const link = voice.session.watchLink;
    expect(liveLink(link).url).toBe(`https://amigos.example.com/watch#${code}`);
    const watch = voice.watchRooms.last;
    watch.setShareSound.mockRejectedValue(new Error('no'));
    link.choose({ computerSound: true });
    voice.server.endWatchLink.mockResolvedValue({ ok: false, reason: 'unreachable' });
    watch.events.ended('lost');
    await tick();
    expect(calls.length).toBeGreaterThan(0);
    expect(JSON.stringify(calls.map((args) => args.map(String)))).not.toContain(code);
    expect(JSON.stringify(voice.session.getView())).not.toContain(code);
  });
});

describe('the share’s sound for guests', () => {
  it('leaves the whole computer’s sound out until the member turns it on', async () => {
    const voice = await withLiveLink();
    expect(voice.watch.sound).toBeUndefined();
    voice.link.choose({ computerSound: true });
    expect(voice.watch.sound).toBe(SOUND);
    voice.link.choose({ computerSound: false });
    expect(voice.watch.sound).toBeUndefined();
  });

  it('asks again for the whole computer’s sound with each new link', async () => {
    const voice = await withLiveLink();
    voice.link.choose({ computerSound: true });
    await voice.link.stop();
    expect(voice.link.getView().choices.computerSound).toBe(false);
    await voice.link.create();
    await tick();
    expect(voice.watchRooms.last.sound).toBeUndefined();
  });

  it('lets guests hear one application’s sound unless the member turns it off', async () => {
    const voice = await withLiveLink({
      pick: { ok: true, audio: 'app', app: 'Hades II', quality: 'standard' },
    });
    expect(voice.session.getView().share.audio).toBe('app');
    expect(voice.watch.sound).toBe(SOUND);
    voice.link.choose({ appSound: false });
    expect(voice.watch.sound).toBeUndefined();
  });

  it('takes the sound down when the application’s sound stops', async () => {
    const voice = await withLiveLink({
      pick: { ok: true, audio: 'app', app: 'Hades II', quality: 'standard' },
    });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    voice.appSound.report({ state: 'failed', reason: 'crashed' });
    expect(voice.session.getView().share.audio).toBe('none');
    expect(voice.watch.sound).toBeUndefined();
  });

  it('publishes no sound for a share without any', async () => {
    const voice = await withLiveLink({ pick: { ok: true, audio: 'none', quality: 'standard' } });
    voice.link.choose({ computerSound: true, appSound: true });
    expect(voice.watch.setShareSound).not.toHaveBeenCalled();
  });
});

describe('the share’s health', () => {
  it('reads the stats of the video guests receive, while it is published', async () => {
    const voice = await withLiveLink();
    voice.watch.report = [{ type: 'outbound-rtp' }];
    await expect(voice.link.shareStats()).resolves.toEqual([{ type: 'outbound-rtp' }]);
    await voice.link.stop();
    await expect(voice.link.shareStats()).resolves.toBeUndefined();
  });
});
