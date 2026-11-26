import { build } from '@partycast/testing';
import { describe, expect, it } from 'vitest';

import { hello, ok, SERVER, setup, tick } from '../test-support/connection';
import { ServerConnection } from './server-connection';

describe('deleted messages (chat.md §3: newest is max(id), mentions go with the message)', () => {
  const me = build('Member', { id: 1 });
  const channel = (lastMessageId?: number) =>
    build('Channel', { id: 7, position: 0, kind: 'text', lastMessageId });
  const read = (mentions: number) => build('ReadState', { channelId: 7, lastReadId: 5, mentions });

  async function connected() {
    const harness = setup();
    const connection = new ServerConnection(SERVER, harness.ports, {
      token: 't',
      expiresAt: 2 ** 40,
    });
    connection.start();
    await tick();
    harness.sockets.last.open();
    harness.sockets.last.receive({ ...hello(), member: me });
    await tick();
    harness.answer('/members', ok([me]));
    harness.answer('/channels', ok([channel(9)]));
    harness.answer('/read-states', ok([read(1)]));
    await tick();
    return { ...harness, connection };
  }

  it('refreshes the channel and read state from the server after an unread message is deleted', async () => {
    const { connection, sockets, answer, fetch } = await connected();
    const before = fetch.mock.calls.length;
    sockets.last.receive({ type: 'messageDeleted', seq: 1, channelId: 7, messageId: 9 });
    await tick();
    const paths = fetch.mock.calls.slice(before).map(([url]) => new URL(url).pathname);
    expect(paths.sort()).toEqual(['/api/v1/channels', '/api/v1/read-states']);
    // A message that arrives meanwhile is applied after the refresh, and counted once.
    const mention = build('Message', { id: 10, channelId: 7, authorId: 2, mentions: [1] });
    sockets.last.receive({ type: 'messageCreated', seq: 2, message: mention });
    answer('/channels', ok([channel(6)]));
    answer('/read-states', ok([read(0)]));
    await tick();
    const state = connection.getState();
    expect(state.channels[0]?.lastMessageId).toBe(10);
    expect(state.readStates.get(7)?.mentions).toBe(1);
    expect(state.synced).toBe(true);
  });

  it('lowers the newest message to what the server says, and clears its mention', async () => {
    const { connection, sockets, answer } = await connected();
    sockets.last.receive({ type: 'messageDeleted', seq: 1, channelId: 7, messageId: 9 });
    await tick();
    answer('/channels', ok([channel()]));
    answer('/read-states', ok([read(0)]));
    await tick();
    const state = connection.getState();
    expect(state.channels[0]?.lastMessageId).toBeUndefined();
    expect(state.readStates.get(7)?.mentions).toBe(0);
  });

  it('leaves the counts alone when a message already read is deleted', async () => {
    const { sockets, fetch } = await connected();
    const before = fetch.mock.calls.length;
    sockets.last.receive({ type: 'messageDeleted', seq: 1, channelId: 7, messageId: 4 });
    sockets.last.receive({ type: 'messageDeleted', seq: 2, channelId: 8, messageId: 40 });
    await tick();
    expect(fetch.mock.calls.length).toBe(before);
  });
});
