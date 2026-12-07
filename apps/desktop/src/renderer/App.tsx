// The renderer's root: provides the services and the translator, applies the theme and
// language from the settings, and routes to the developer-only stream and voice view checks.

import { useEffect, useMemo, useSyncExternalStore } from 'react';

import { Root } from './app/Root';
import { type Services, ServicesContext, useServices } from './app/services';
import { usePresenceReporting } from './app/usePresence';
import { useAppearance } from './appearance/useAppearance';
import { StreamCheck } from './dev/StreamCheck';
import { isVoiceViewScenario, VOICE_VIEW_ROUTE, VoiceViewCheck } from './dev/VoiceViewCheck';
import { isWatchLinkScenario, WATCH_LINK_ROUTE, WatchLinkCheck } from './dev/WatchLinkCheck';
import { I18nContext } from './i18n/context';
import { resolveLocale } from './i18n/locale';
import { createTranslator, type Translator } from './i18n/translate';
import { HighlightingContext } from './markdown/useHighlight';
import { useBadge, useNotifications } from './notifications/useNotifications';
import { useSettings } from './store/hooks';
import { useMediaReporting, useTrayAndQuit, useUpdatesLoaded } from './updates/background';
import { usePushToTalk, useVoiceCues, useVoiceFollowsServers } from './voice/hooks';

/** The Phase 0 screen-capture check, kept for developers and its end-to-end test. */
export const STREAM_CHECK_ROUTE = '#/dev/stream-check';

export function App({ services }: { services: Services }) {
  const settings = useSettings(services.settings);
  const locale = resolveLocale(settings.locale, services.systemLanguages);
  const translator = useMemo(() => createTranslator(locale), [locale]);
  const route = useSyncExternalStore(subscribeToHash, () => window.location.hash);

  useLanguage(services, translator);
  useAppearance(services.bridge, services.appearance, settings.appearance);
  useEffect(() => () => services.connections.stopAll(), [services]);
  useProfileSync(services);
  usePresenceReporting(services);
  useNotifications(services, translator.t);
  useBadge(services);
  usePushToTalk(services, settings.voice);
  useVoiceCues(services);
  useVoiceFollowsServers(services);
  useUpdatesLoaded(services.updates);
  useMediaReporting(services);
  useTrayAndQuit(services);

  return (
    <ServicesContext value={services}>
      <I18nContext value={translator}>
        <HighlightingContext value={services.highlighting}>
          <Routed route={route} />
        </HighlightingContext>
      </I18nContext>
    </ServicesContext>
  );
}

/** The app, or a developer-only check its route names. */
function Routed({ route }: { route: string }) {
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
  return <Root />;
}

/** The document's language and title, and the language of the main process's dialogs. */
function useLanguage(services: Services, translator: Translator) {
  const { locale } = translator;
  useEffect(() => {
    document.documentElement.lang = locale;
    document.title = translator.t('app.name');
  }, [locale, translator]);
  useEffect(() => {
    services.bridge.app.setLocale(locale).catch((error: unknown) => {
      console.error('Could not tell the main process the language', error);
    });
  }, [services, locale]);
}

/**
 * Keeps each server's profile fields that follow the default up to date with it; the
 * sync itself sends no default field that was lost and not kept since (ADR 0016).
 */
function useProfileSync(services: Services) {
  useEffect(() => services.profileSync.start(), [services]);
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

function subscribeToHash(listener: () => void): () => void {
  window.addEventListener('hashchange', listener);
  return () => window.removeEventListener('hashchange', listener);
}
