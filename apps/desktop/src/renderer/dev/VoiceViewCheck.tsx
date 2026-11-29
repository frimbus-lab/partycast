// The voice view with fixed people and videos, beside the voice panel, for the visual
// suite and for developers (#/dev/voice-view/people, #/dev/voice-view/streams): the real
// view, panel and voice session, over a demo room that shows stills (demo-room.ts) and a
// server state written here, so every run renders the same pixels without LiveKit. No
// server is joined.

import type { Member, VoiceState } from '@partycast/protocol';
import { useEffect, useState } from 'react';

import { type Services, ServicesContext, useServices } from '../app/services';
import { initialState, type ServerState } from '../store/server-state';
import { VoicePanel } from '../voice/VoicePanel';
import { VoiceView } from '../voice/view/VoiceView';
import { type VoiceServer, VoiceSession } from '../voice/voice-session';
import { DemoRoom } from './demo-room';

export const VOICE_VIEW_ROUTE = '#/dev/voice-view/';

export type VoiceViewScenario = 'people' | 'streams';

const ORIGIN = 'https://voice-view.invalid';
const LOUNGE = { id: 10, name: 'Lounge', kind: 'voice', position: 0 } as const;
const JOINED_AT = 1_768_478_400;
const NAMES = ['Ana', 'Bruno', 'Carla', 'Diego', 'Elis'];

const member = (nickname: string, index: number): Member => ({
  id: index + 1,
  nickname,
  role: index === 0 ? 'owner' : 'member',
  joinedAt: JOINED_AT,
});

const inLounge = (memberId: number, flags: Partial<VoiceState> = {}): VoiceState => ({
  memberId,
  channelId: LOUNGE.id,
  selfMute: false,
  selfDeaf: false,
  video: false,
  screen: false,
  ...flags,
});

/** Ana's server: Bruno and Elis share, Carla's camera is on, Diego is muted, Elis deafened. */
function demoState(): ServerState {
  const members = NAMES.map(member);
  const voice = [
    inLounge(1),
    inLounge(2, { screen: true }),
    inLounge(3, { video: true }),
    inLounge(4, { selfMute: true }),
    inLounge(5, { screen: true, selfMute: true, selfDeaf: true }),
  ];
  return {
    ...initialState,
    status: { state: 'connected', since: 0, caughtUp: true },
    synced: true,
    me: members[0],
    members: new Map(members.map((m) => [m.id, m])),
    voiceChannels: [LOUNGE],
    voice: new Map(voice.map((state) => [state.memberId, state])),
    media: ['voice', 'camera', 'screenShare'],
    online: new Set([1, 2, 3, 4, 5]),
  };
}

const DEMO_SERVER: VoiceServer = {
  server: { origin: ORIGIN, fingerprint: 'pc1-voiceview' },
  mediaUrl: ORIGIN,
  voiceToken: () =>
    Promise.resolve({
      ok: true,
      value: { token: '', sources: ['microphone', 'camera', 'screenShare', 'screenShareAudio'] },
    }),
  setVoice: () => undefined,
  voiceWithdrawn: () => undefined,
};

export function VoiceViewCheck({ scenario }: { scenario: VoiceViewScenario }) {
  const services = useServices();
  const demo = useDemoSession(services, scenario);
  if (!demo) {
    return null;
  }
  return (
    <ServicesContext value={demo}>
      <div className="dev-page voice-view-check">
        <div className="voice-view-check__sidebar">
          <VoicePanel />
        </div>
        <VoiceView server={{ origin: ORIGIN, state: demoState() }} />
      </div>
    </ServicesContext>
  );
}

/** The app's services with a voice session of their own, in Lounge, set up as `scenario`. */
function useDemoSession(services: Services, scenario: VoiceViewScenario) {
  const [demo, setDemo] = useState<Services>();
  useEffect(() => {
    let room: DemoRoom | undefined;
    const voice = new VoiceSession({
      createRoom: (events) => {
        room = new DemoRoom(events);
        return room;
      },
      media: services.media,
      settings: services.settings,
      capture: {
        pick: () => Promise.resolve({ ok: true, audio: true, quality: 'standard' }),
        cancel: () => Promise.resolve(),
      },
    });
    voice
      .join(DEMO_SERVER, LOUNGE.id)
      .then(() => room && stage(voice, room, scenario))
      .then(() => setDemo({ ...services, voice }))
      .catch((error: unknown) => console.error('Could not set up the voice view check', error));
    return () => void voice.leave();
  }, [services, scenario]);
  return demo;
}

/** What LiveKit would report in Lounge, and, for `streams`, what Ana watches and shares. */
async function stage(voice: VoiceSession, room: DemoRoom, scenario: VoiceViewScenario) {
  room.events.shares(['2', '5']);
  room.events.audible(['2', '5']);
  room.events.cameras(['3']);
  room.events.speakers(['2']);
  if (scenario === 'people') {
    return;
  }
  for (const key of ['screen:2', 'screen:5', 'camera:3']) {
    voice.videos.watch(key, true);
  }
  voice.videos.focus('screen:2');
  voice.videos.setAudio('screen:5', { muted: true });
  await voice.share();
  room.events.sharing(true);
}
