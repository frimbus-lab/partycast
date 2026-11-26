import { fc, test } from '@fast-check/vitest';
import { describe, expect, it } from 'vitest';

import { nextUnread, type ServerChannels } from './unread-channels';

const servers: ServerChannels[] = [
  {
    origin: 'https://a.example',
    channels: [
      { id: 1, unread: false },
      { id: 2, unread: true },
      { id: 3, unread: false },
    ],
  },
  {
    origin: 'https://b.example',
    channels: [
      { id: 1, unread: true },
      { id: 4, unread: false },
    ],
  },
];

describe('the next unread channel', () => {
  it('goes forward and back across servers, coming around at the ends', () => {
    const here = { origin: 'https://a.example', channelId: 1 };
    expect(nextUnread(servers, here, 1)).toEqual({ origin: 'https://a.example', channelId: 2 });
    expect(nextUnread(servers, { origin: 'https://a.example', channelId: 2 }, 1)).toEqual({
      origin: 'https://b.example',
      channelId: 1,
    });
    expect(nextUnread(servers, { origin: 'https://b.example', channelId: 4 }, 1)).toEqual({
      origin: 'https://a.example',
      channelId: 2,
    });
    expect(nextUnread(servers, here, -1)).toEqual({ origin: 'https://b.example', channelId: 1 });
  });

  it('starts at either end from nowhere, and finds nothing when all is read', () => {
    expect(nextUnread(servers, undefined, 1)).toEqual({
      origin: 'https://a.example',
      channelId: 2,
    });
    expect(nextUnread(servers, undefined, -1)).toEqual({
      origin: 'https://b.example',
      channelId: 1,
    });
    const read = servers.map((server) => ({
      ...server,
      channels: server.channels.map((c) => ({ ...c, unread: false })),
    }));
    expect(nextUnread(read, undefined, 1)).toBeUndefined();
    expect(nextUnread([], undefined, 1)).toBeUndefined();
  });

  test.prop([
    fc.array(fc.boolean(), { minLength: 1, maxLength: 12 }),
    fc.nat(),
    fc.constantFrom<1 | -1>(1, -1),
  ])('always lands on another unread channel, if there is one', (flags, pick, direction) => {
    const channels = flags.map((unread, index) => ({ id: index + 1, unread }));
    const from = { origin: 'https://a.example', channelId: (pick % flags.length) + 1 };
    const place = nextUnread([{ origin: from.origin, channels }], from, direction);
    const others = channels.filter((channel) => channel.unread && channel.id !== from.channelId);
    expect(place === undefined).toBe(others.length === 0);
    if (place) {
      expect(others.map((channel) => channel.id)).toContain(place.channelId);
    }
  });
});
