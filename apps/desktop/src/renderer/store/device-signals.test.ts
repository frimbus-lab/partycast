import { CLOSE } from '@partycast/protocol';
import { build } from '@partycast/testing';
import { describe, expect, it, vi } from 'vitest';

import { fakeBridge } from '../test-support/bridge';
import { hello, ok, SERVER, setup, tick } from '../test-support/connection';
import { followDeviceSignals } from './device-signals';
import { ServerConnections } from './server-connections';

async function connectedServer() {
  const context = setup();
  const connections = new ServerConnections(context.ports);
  const bridge = fakeBridge();
  const stop = followDeviceSignals(connections, bridge.devices, bridge.recoveryPhrase);
  connections.sync([SERVER]);
  await tick();
  context.sockets.last.open();
  context.sockets.last.receive(hello());
  await tick();
  context.answer('/members', ok([]));
  context.answer('/channels', ok([]));
  context.answer('/read-states', ok([]));
  await tick();
  return { ...context, connections, bridge, stop };
}

describe('followDeviceSignals', () => {
  it('has the main process read the inbox after ready and on inbox, passing no content', async () => {
    const { sockets, bridge } = await connectedServer();
    expect(bridge.devices.inbox).toHaveBeenCalledWith(SERVER.origin);
    bridge.devices.inbox.mockClear();
    sockets.last.receive({ type: 'inbox', seq: 1, message: build('InboxMessage') });
    expect(bridge.devices.inbox.mock.calls).toEqual([[SERVER.origin]]);
  });

  it('refreshes the device list when devicesUpdated arrives', async () => {
    const { sockets, bridge } = await connectedServer();
    sockets.last.receive({ type: 'devicesUpdated', seq: 1, devices: [build('Device')] });
    expect(bridge.devices.updated).toHaveBeenCalledWith(SERVER.origin);
  });

  it('stops reconnecting after 4009 and has the main process mark the server, once', async () => {
    const { sockets, bridge, connections, clock } = await connectedServer();
    sockets.last.closeWith(CLOSE.deviceRevoked);
    const connection = connections.get(SERVER.origin);
    expect(connection?.getState().status).toEqual({
      state: 'failed',
      failure: { reason: 'device_revoked' },
    });
    connection?.setPresence('idle');
    clock.advance(60 * 60_000);
    await tick();
    expect(sockets.opened).toHaveLength(1);
    expect(bridge.devices.revoked).toHaveBeenCalledTimes(1);
    expect(bridge.devices.revoked).toHaveBeenCalledWith(SERVER.origin);
  });

  it('reports a server that refuses this device at sign-in too, and a later revocation again', async () => {
    const { ports, signIn } = setup();
    signIn.mockResolvedValue({ ok: false, reason: 'device_revoked' });
    const connections = new ServerConnections(ports);
    const bridge = fakeBridge();
    followDeviceSignals(connections, bridge.devices, bridge.recoveryPhrase);
    connections.sync([SERVER]);
    await tick();
    expect(bridge.devices.revoked).toHaveBeenCalledWith(SERVER.origin);
    signIn.mockResolvedValue({ ok: false, reason: 'unreachable' });
    connections.get(SERVER.origin)?.retry();
    await tick();
    signIn.mockResolvedValue({ ok: false, reason: 'device_revoked' });
    connections.get(SERVER.origin)?.retry();
    await tick();
    expect(bridge.devices.revoked).toHaveBeenCalledTimes(2);
  });

  it('says so when the main process cannot be told, and stops following', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { sockets, bridge, stop } = await connectedServer();
    bridge.devices.updated.mockRejectedValue(new Error('gone'));
    sockets.last.receive({ type: 'devicesUpdated', seq: 1, devices: [] });
    await tick();
    expect(warn).toHaveBeenCalled();
    stop();
    sockets.last.receive({ type: 'devicesUpdated', seq: 2, devices: [] });
    expect(bridge.devices.updated).toHaveBeenCalledTimes(1);
  });
});

describe('recoveryUpdated', () => {
  it('has the main process read the phrase there again, passing only the origin', async () => {
    const { sockets, bridge } = await connectedServer();
    const recovery = build('Recovery');
    sockets.last.receive({ type: 'recoveryUpdated', seq: 1, recovery });
    expect(bridge.recoveryPhrase.updated.mock.calls).toEqual([[SERVER.origin]]);
  });
});
