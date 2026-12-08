// The developer-only pages, each on a route under `#/dev/`: the stream check and the
// scenes the visual end-to-end tests photograph. The app loads this module on demand,
// and only in a build that is not packaged (App.tsx), so an installed app has no way in.

import type { ReactNode } from 'react';

import { useServices } from '../app/services';
import { StreamCheck } from './StreamCheck';
import { isVoiceViewScenario, VOICE_VIEW_ROUTE, VoiceViewCheck } from './VoiceViewCheck';
import { isWatchLinkScenario, WATCH_LINK_ROUTE, WatchLinkCheck } from './WatchLinkCheck';

import './dev.css';

/** The screen-capture check: a capture encoded as H.264, with its live statistics. */
const STREAM_CHECK_ROUTE = '#/dev/stream-check';

interface DevPageProps {
  readonly route: string;
  /** The app, shown when `route` names no developer page. */
  readonly children: ReactNode;
}

export function DevPage({ route, children }: DevPageProps) {
  if (route === STREAM_CHECK_ROUTE) {
    return <StreamCheckPage />;
  }
  const scenario = route.startsWith(VOICE_VIEW_ROUTE) ? route.slice(VOICE_VIEW_ROUTE.length) : '';
  if (isVoiceViewScenario(scenario)) {
    return <VoiceViewCheck key={scenario} scenario={scenario} />;
  }
  const link = route.startsWith(WATCH_LINK_ROUTE) ? route.slice(WATCH_LINK_ROUTE.length) : '';
  if (isWatchLinkScenario(link)) {
    return <WatchLinkCheck key={link} scenario={link} />;
  }
  return children;
}

function StreamCheckPage() {
  const { bridge } = useServices();
  return (
    <main className="dev-page">
      <h1>Developer tools</h1>
      <StreamCheck capture={bridge.capture} />
    </main>
  );
}
