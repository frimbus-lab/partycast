import { build } from '@partycast/testing';
import { describe, expect, it } from 'vitest';

import { hello, ok, SERVER, setup, tick } from '../test-support/connection';
import { ServerConnection } from './server-connection';

describe('ServerConnection and voice', () => {
  it('takes the media features and LiveKit URL from the joining session, then from every sign-in', async () => {
    const { ports, signIn, sockets } = setup();
    const livekitUrl = 'wss://lk.example.com/';
    const joined = { token: 't', expiresAt: 1, media: ['voice' as const], livekitUrl };
    const connection = new ServerConnection(SERVER, ports, joined);
    expect(connection.getState().media).toEqual(['voice']);
    expect(connection.mediaUrl).toBe(livekitUrl);
    signIn.mockResolvedValueOnce({
      ok: true,
      value: { server: SERVER, token: 'u', expiresAt: 2 ** 40, member: build('Member'), media: [] },
    });
    connection.start();
    await tick();
    expect(signIn).toHaveBeenCalled();
    expect(connection.getState().media).toEqual([]);
    expect(connection.mediaUrl).toBe(SERVER.origin);
    expect(sockets.opened).toHaveLength(1);
  });

  it('stops offering voice when the server refuses it', () => {
    const { ports } = setup();
    const connection = new ServerConnection(SERVER, ports, {
      token: 't',
      expiresAt: 2 ** 40,
      media: ['voice', 'camera'],
    });
    connection.voiceWithdrawn();
    expect(connection.getState().media).toEqual(['camera']);
  });

  it('asks for a voice token for the channel', async () => {
    const { ports, answer, fetch } = setup();
    const connection = new ServerConnection(SERVER, ports, { token: 't', expiresAt: 2 ** 40 });
    const token = connection.voiceToken(5);
    await tick();
    answer(
      '/channels/5/voice-token',
      ok({ token: 'lk', expiresAt: 1, identity: '1', sources: [] }),
    );
    expect(await token).toMatchObject({ ok: true, value: { token: 'lk' } });
    expect(fetch).toHaveBeenCalledWith(
      `${SERVER.origin}/api/v1/channels/5/voice-token`,
      expect.objectContaining({ method: 'POST' }),
    );
  });

  it('reports the voice switches once connected, and each change', async () => {
    const { ports, sockets } = setup();
    const connection = new ServerConnection(SERVER, ports, { token: 't', expiresAt: 2 ** 40 });
    connection.setVoice({ selfMute: true, selfDeaf: false });
    connection.start();
    await tick();
    sockets.last.open();
    sockets.last.receive(hello());
    const voiceFrames = () => sockets.last.sent.filter((frame) => frame.type === 'voice');
    expect(voiceFrames()).toEqual([{ type: 'voice', selfMute: true, selfDeaf: false }]);
    connection.setVoice({ selfMute: false, selfDeaf: false });
    expect(voiceFrames()).toHaveLength(2);
  });
});
