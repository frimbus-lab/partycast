// The voice view with fixed people and videos, beside the voice panel, for the visual
// suite and for developers (#/dev/voice-view/people, #/dev/voice-view/streams): the real
// view, panel and voice session, over a demo room that shows stills (demo-room.ts) and a
// server state written here, so every run renders the same pixels without LiveKit. No
// server is joined.

import type { Member, VoiceState } from '@partycast/protocol';
import { useEffect, useState } from 'react';

import type { Administration } from '../admin/menu-entries';
import { type Services, ServicesContext, useServices } from '../app/services';
import type { Clock } from '../connection/ports';
import { initialState, type ServerState } from '../store/server-state';
import { VoiceChannels } from '../voice/VoiceChannels';
import { VoicePanel } from '../voice/VoicePanel';
import { VoiceView } from '../voice/view/VoiceView';
import { type VoiceServer, VoiceSession } from '../voice/voice-session';
import type { WatchRoomFactory } from '../voice/watch-link/watch-room';
import { DemoRoom, type Shape } from './demo-room';

export const VOICE_VIEW_ROUTE = '#/dev/voice-view/';

/** What each scenario watches, focuses and does; the people are always the same. */
const SCENARIOS = {
  people: { watch: [], focus: undefined, share: false, reconnecting: false },
  reconnecting: { watch: [], focus: undefined, share: false, reconnecting: true },
  'share-health': {
    watch: [],
    focus: undefined,
    share: true,
    reconnecting: false,
    softwareShare: true,
  },
  streams: {
    watch: ['screen:2', 'screen:5', 'camera:3'],
    focus: 'screen:2',
    share: true,
    reconnecting: false,
  },
  'focus-second': {
    watch: ['screen:2', 'screen:5', 'camera:3'],
    focus: 'screen:5',
    share: false,
    reconnecting: false,
  },
  // Shares that are not 16:9, an ultrawide screen and a tall window, each shown whole.
  shapes: {
    watch: ['screen:2', 'screen:5'],
    focus: undefined,
    share: false,
    reconnecting: false,
    shapes: [
      ['screen:2', { width: 3440, height: 1440 }],
      ['screen:5', { width: 608, height: 1080 }],
    ],
  },
  'grid-2': {
    watch: ['screen:2', 'screen:5'],
    focus: undefined,
    share: false,
    reconnecting: false,
  },
  'grid-3': {
    watch: ['screen:2', 'screen:5', 'camera:3'],
    focus: undefined,
    share: false,
    reconnecting: false,
  },
  'grid-4': {
    watch: ['screen:2', 'screen:5', 'camera:3', 'camera:4'],
    focus: undefined,
    share: false,
    reconnecting: false,
  },
} satisfies Record<string, Scenario>;

interface Scenario {
  readonly watch: readonly string[];
  readonly focus: string | undefined;
  readonly share: boolean;
  readonly reconnecting: boolean;
  /** The member's share is encoded on the processor, so the voice panel says so. */
  readonly softwareShare?: boolean;
  /** The videos that are not 1280×720, and their shape. */
  readonly shapes?: readonly (readonly [string, Shape])[];
}

export type VoiceViewScenario = keyof typeof SCENARIOS;

export const isVoiceViewScenario = (name: string): name is VoiceViewScenario =>
  Object.hasOwn(SCENARIOS, name);

export const ORIGIN = 'https://voice-view.invalid';
export const LOUNGE = { id: 10, name: 'Lounge', kind: 'voice', position: 0 } as const;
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

/**
 * Ana's server: Bruno and Elis share, Carla's and Diego's cameras are on, Diego is muted,
 * Elis deafened; with `webGuests`, Bruno's share is open to that many browser guests.
 */
export function demoState(webGuests?: number): ServerState {
  const members = NAMES.map(member);
  const voice = [
    inLounge(1),
    inLounge(2, { screen: true, ...(webGuests === undefined ? {} : { webGuests }) }),
    inLounge(3, { video: true }),
    inLounge(4, { selfMute: true, video: true }),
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

export const DEMO_SERVER: VoiceServer = {
  server: { origin: ORIGIN, fingerprint: 'pc1-voiceview' },
  mediaUrl: ORIGIN,
  voiceToken: () =>
    Promise.resolve({
      ok: true,
      value: { token: '', sources: ['microphone', 'camera', 'screenShare', 'screenShareAudio'] },
    }),
  setVoice: () => undefined,
  voiceWithdrawn: () => undefined,
  createWatchLink: () => Promise.resolve({ ok: false, reason: 'feature_disabled' }),
  endWatchLink: () => Promise.resolve({ ok: true, value: null }),
};

export function VoiceViewCheck({ scenario }: { scenario: VoiceViewScenario }) {
  const services = useServices();
  const demo = useDemoSession(services, scenario);
  if (!demo) {
    return null;
  }
  return (
    <ServicesContext value={demo}>
      <div className="dev-page voice-view-check" data-scenario={scenario}>
        <div className="voice-view-check__sidebar">
          <VoiceChannels server={{ connection: DEMO_SERVER, state: demoState() }} admin={ADMIN} />
          <VoicePanel here={ORIGIN} />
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
    const { voice, room } = demoSession(services, () => {
      throw new Error('The voice view check makes no watch link');
    });
    voice
      .join(DEMO_SERVER, LOUNGE.id)
      .then(() => room() && stage(voice, room() as DemoRoom, scenario))
      .then(() => setDemo({ ...services, voice }))
      .catch((error: unknown) => console.error('Could not set up the voice view check', error));
    return () => void voice.leave();
  }, [services, scenario]);
  return demo;
}

/**
 * A voice session over a demo room, whose picker shares with the computer's sound and
 * whose application sound is unsupported; `room` is the demo room once it is made.
 */
export function demoSession(services: Services, createWatchRoom: WatchRoomFactory) {
  let room: DemoRoom | undefined;
  const voice = new VoiceSession({
    createRoom: (events) => {
      room = new DemoRoom(events);
      return room;
    },
    createWatchRoom,
    media: services.media,
    settings: services.settings,
    clock: DEMO_CLOCK,
    capture: {
      pick: () => Promise.resolve({ ok: true, audio: 'system', quality: 'standard' }),
      settled: () => Promise.resolve(null),
      cancel: () => Promise.resolve(),
      onAbandoned: () => () => undefined,
    },
    appSound: {
      start: () => Promise.resolve({ ok: false, reason: 'unsupported' }),
      stop: () => undefined,
      onStatus: () => () => undefined,
    },
  });
  return { voice, room: () => room };
}

/**
 * The session's time, twenty times faster than the wall's, so a note that waits for a
 * strain to hold for a while (share-health.ts) shows within a second or so. Nothing else
 * the demo shows waits on the session's clock.
 */
export const DEMO_CLOCK: Clock = {
  now: () => Date.now(),
  setTimeout: (callback, ms) => window.setTimeout(callback, ms / 20),
  clearTimeout: (handle) => window.clearTimeout(handle),
};

/** Nobody here administers anything. */
export const ADMIN: Administration = {
  me: undefined,
  channels: [],
  open: () => undefined,
  move: () => undefined,
  leave: () => undefined,
};

/** What LiveKit would report in Lounge, and what Ana watches, focuses and shares. */
async function stage(voice: VoiceSession, room: DemoRoom, name: VoiceViewScenario) {
  const scenario: Scenario = SCENARIOS[name];
  room.events.shares(['2', '5']);
  room.events.audible(['2', '5']);
  room.events.cameras(['3', '4']);
  room.events.speakers(['2']);
  for (const key of scenario.watch) {
    voice.videos.watch(key, true);
  }
  voice.videos.focus(scenario.focus);
  if (scenario.watch.includes('screen:5')) {
    voice.videos.setAudio('screen:5', { muted: true });
  }
  room.softwareShare = scenario.softwareShare ?? false;
  room.shapes = new Map(scenario.shapes);
  if (scenario.share) {
    await voice.share();
    room.events.sharing(true);
  }
  if (scenario.reconnecting) {
    room.events.state('resuming');
  }
}
