// The invitation to watch in a browser, in each of its states, and the mark of a share
// open to browser guests, for the visual suite and for developers (#/dev/watch-link/live-guests):
// the real voice session, panel, view and dialog over the voice view check's demo room
// (VoiceViewCheck.tsx) and a watch room that only says it connected, so every run renders
// the same pixels without LiveKit or a server. How many watch Ana's share is her voice
// state's `webGuests`, as the server would announce it.

import type { WatchLink } from '@partycast/protocol';
import { useEffect, useState } from 'react';

import { type Services, ServicesContext, useServices } from '../app/services';
import type { ServerConnection } from '../store/server-connection';
import type { ServerConnections } from '../store/server-connections';
import { initialState, type ServerState } from '../store/server-state';
import { VoiceChannels } from '../voice/VoiceChannels';
import { VoicePanel } from '../voice/VoicePanel';
import { VoiceView } from '../voice/view/VoiceView';
import type { VoiceSession } from '../voice/voice-session';
import { WatchLinkDialog } from '../voice/watch-link/WatchLinkDialog';
import type { WatchRoom } from '../voice/watch-link/watch-room';
import type { DemoRoom } from './demo-room';
import { ADMIN, DEMO_SERVER, demoSession, demoState, LOUNGE, ORIGIN } from './VoiceViewCheck';

export const WATCH_LINK_ROUTE = '#/dev/watch-link/';

/** What the invitation shows: nothing created, live with or without guests, ended, failed. */
const SCENARIOS = {
  indicator: { dialog: false, create: 'none', stop: false },
  invite: { dialog: true, create: 'none', stop: false },
  'live-guests': { dialog: true, create: 'ok', guests: 3, stop: false },
  'live-nobody': { dialog: true, create: 'ok', guests: 0, stop: false },
  ended: { dialog: true, create: 'ok', stop: true },
  error: { dialog: true, create: 'refused', stop: false },
} as const satisfies Record<string, Scenario>;

interface Scenario {
  readonly dialog: boolean;
  readonly create: 'none' | 'ok' | 'refused';
  /** Ana's `webGuests`, while her link is live. */
  readonly guests?: number;
  readonly stop: boolean;
}

export type WatchLinkScenario = keyof typeof SCENARIOS;

export const isWatchLinkScenario = (name: string): name is WatchLinkScenario =>
  Object.hasOwn(SCENARIOS, name);

const LINK: WatchLink = {
  id: 1,
  code: 'demodemodemodemodemodemode',
  endsAt: 0,
  maxGuests: 10,
  publish: { token: '', expiresAt: 0, identity: '1', sources: ['microphone', 'screenShare'] },
};

export function WatchLinkCheck({ scenario }: { scenario: WatchLinkScenario }) {
  const services = useServices();
  const demo = useDemoLink(services, scenario);
  if (!demo) {
    return null;
  }
  const state = demoState(3);
  return (
    <ServicesContext value={demo}>
      <div className="dev-page voice-view-check watch-link-check" data-scenario={scenario}>
        <div className="voice-view-check__sidebar">
          <VoiceChannels server={{ connection: DEMO_SERVER, state }} admin={ADMIN} />
          <VoicePanel here={ORIGIN} />
        </div>
        <VoiceView server={{ origin: ORIGIN, state }} />
        {SCENARIOS[scenario].dialog ? <WatchLinkDialog close={() => undefined} /> : null}
      </div>
    </ServicesContext>
  );
}

/**
 * The app's connections, where the demo origin holds only Ana and her voice state with
 * `guests` as `webGuests`, as the server announces it; nothing else the dialog or the
 * panel reads of a connection changes.
 */
function connectionsWith(connections: ServerConnections, guests: number): ServerConnections {
  const state = demoState(3);
  const ana = state.voice.get(1);
  const own: ServerState = {
    ...initialState,
    me: state.me,
    voice: new Map(ana ? [[1, { ...ana, webGuests: guests }]] : []),
  };
  const demo = { getState: () => own } as ServerConnection;
  const get = (origin: string) => (origin === ORIGIN ? demo : connections.get(origin));
  return Object.assign(Object.create(connections) as ServerConnections, { get });
}

/** A watch room that connects and publishes at once. */
class DemoWatchRoom implements WatchRoom {
  connect = () => Promise.resolve();
  disconnect = () => Promise.resolve();
  publishShare = () => Promise.resolve();
  setShareSound = () => Promise.resolve();
  setMicrophone = () => Promise.resolve();
  dropMicrophone = () => Promise.resolve();
  switchMicrophone = () => Promise.resolve();
  shareStats = () => Promise.resolve(undefined);
}

/** The app's services with a voice session sharing in Lounge, its link set up as `name`. */
function useDemoLink(services: Services, name: WatchLinkScenario) {
  const [demo, setDemo] = useState<Services>();
  useEffect(() => {
    const scenario: Scenario = SCENARIOS[name];
    const { voice, room } = demoSession(services, () => new DemoWatchRoom());
    const server = { ...DEMO_SERVER, createWatchLink: () => Promise.resolve(created(scenario)) };
    voice
      .join(server, LOUNGE.id)
      .then(() => room() && stage(voice, room() as DemoRoom, scenario))
      .then(() => {
        const { guests } = scenario;
        const connections =
          guests === undefined
            ? services.connections
            : connectionsWith(services.connections, guests);
        setDemo({ ...services, voice, connections });
      })
      .catch((error: unknown) => console.error('Could not set up the watch link check', error));
    return () => void voice.leave();
  }, [services, name]);
  return demo;
}

/** What the server answers when the link is created. */
function created(scenario: Scenario) {
  return scenario.create === 'ok'
    ? { ok: true as const, value: LINK }
    : { ok: false as const, reason: 'not_sharing' as const };
}

/** Ana shares her screen, and her link is created and stopped as `scenario` says. */
async function stage(voice: VoiceSession, room: DemoRoom, scenario: Scenario) {
  room.events.shares(['2', '5']);
  await voice.share();
  room.events.sharing(true);
  if (scenario.create !== 'none') {
    await voice.watchLink.create();
  }
  if (scenario.stop) {
    await voice.watchLink.stop();
  }
}
