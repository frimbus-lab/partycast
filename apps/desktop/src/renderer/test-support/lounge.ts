// The app joined to a server with a voice channel, Lounge, and in voice there: for the
// voice view's component tests. Bruno, with a picture, shares; members 3 to 6 are there to
// be watched too.

import { build } from '@partycast/testing';
import { fireEvent, screen, within } from '@testing-library/react';

import { type ChatFixture, connectChat, ME, settle } from './chat';
import { DIGEST, profileApi } from './profile';

const LOUNGE = build('Channel', { id: 5, name: 'Lounge', kind: 'voice', position: 1 });
const SOURCES = ['microphone', 'camera', 'screenShare', 'screenShareAudio'];
export const inLounge = (memberId: number, flags: { screen?: boolean; video?: boolean } = {}) => ({
  memberId,
  channelId: 5,
  selfMute: false,
  selfDeaf: false,
  video: flags.video ?? false,
  screen: flags.screen ?? false,
});
const people = (...ids: number[]) =>
  ids.map((id) => build('Member', { id, nickname: `Member ${id}`, role: 'member' }));

export async function joinLounge(fixture: ChatFixture = {}) {
  const general = build('Channel', { id: 1, name: 'general', kind: 'text', position: 0 });
  const bruno = build('Member', { id: 2, nickname: 'Bruno', role: 'member', avatar: DIGEST });
  const pictures = profileApi();
  const chat = await connectChat({
    channels: [general, LOUNGE],
    members: [ME, bruno, ...people(3, 4, 5, 6)],
    media: ['voice', 'camera', 'screenShare'],
    voice: [inLounge(2, { screen: true })],
    answer: (request) =>
      request.path === '/channels/5/voice-token'
        ? {
            status: 200,
            body: { token: 'lk', expiresAt: 2 ** 40, identity: '1', sources: SOURCES },
          }
        : pictures(request),
    ...fixture,
  });
  const join = fixture.locale === 'pt-BR' ? /^Entrar em Lounge/ : /^Join Lounge/;
  fireEvent.click(screen.getByRole('button', { name: join }));
  await settle();
  return { ...chat, room: chat.services.rooms.last };
}

export const voiceView = () => within(screen.getByRole('main', { name: 'Voice view' }));
export const panel = () => within(screen.getByRole('region', { name: 'Voice' }));
export const sidebar = () => within(screen.getByRole('region', { name: 'Voice channels' }));
