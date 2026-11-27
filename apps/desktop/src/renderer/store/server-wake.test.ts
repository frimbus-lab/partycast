import { describe, expect, it, vi } from 'vitest';

import { hello, ok, SERVER, setup, tick } from '../test-support/connection';
import { ServerConnections, WAKE_SPREAD_MS } from './server-connections';

describe('ServerConnections wakes', () => {
  it('spreads a wake over the servers, and passes focus on at once', () => {
    const { ports, network, clock } = setup();
    const connections = new ServerConnections(ports);
    connections.sync([SERVER, { ...SERVER, origin: 'https://other.example.com' }]);
    const [first, second] = connections.list().map((connection) => vi.spyOn(connection, 'wake'));
    network.wake('online');
    expect(first).toHaveBeenCalledWith('online');
    expect(second).not.toHaveBeenCalled();
    clock.advance(WAKE_SPREAD_MS / 2);
    expect(second).toHaveBeenCalledWith('online');
    network.wake('focus');
    expect(second).toHaveBeenLastCalledWith('focus');
    connections.stopAll();
    network.wake('resume');
    expect(first).toHaveBeenCalledTimes(2);
  });

  it('opens the queue only once connected, synced and caught up', async () => {
    const { ports, sockets, answer } = setup();
    const connections = new ServerConnections(ports);
    connections.sync([SERVER]);
    const connection = connections.get(SERVER.origin);
    await tick();
    expect(connection?.canSend()).toBe(false);
    sockets.last.open();
    sockets.last.receive(hello());
    await tick();
    for (const path of ['/members', '/channels', '/read-states']) {
      answer(path, ok([]));
    }
    await tick();
    await tick();
    expect(connection?.canSend()).toBe(false);
    const ping = sockets.last.sent.findLast((frame) => frame.type === 'ping');
    sockets.last.receive({ type: 'pong', nonce: ping?.type === 'ping' ? ping.nonce : 0 });
    expect(connection?.canSend()).toBe(true);
  });
});
