// The renderer's root: provides the services and the translator, applies the theme and
// language from the settings, and, in a build that is not packaged, routes to the
// developer-only pages.

import { lazy, Suspense, useEffect, useMemo, useState, useSyncExternalStore } from 'react';

import { Root } from './app/Root';
import { type Services, ServicesContext } from './app/services';
import { usePresenceReporting } from './app/usePresence';
import { useAppearance } from './appearance/useAppearance';
import { I18nContext } from './i18n/context';
import { resolveLocale } from './i18n/locale';
import { createTranslator, type Translator } from './i18n/translate';
import { HighlightingContext } from './markdown/useHighlight';
import { useBadge, useNotifications } from './notifications/useNotifications';
import { useSettings } from './store/hooks';
import { useMediaReporting, useTrayAndQuit, useUpdatesLoaded } from './updates/background';
import { usePushToTalk, useVoiceCues, useVoiceFollowsServers } from './voice/hooks';

/** Routes under this one are the developer-only pages (dev/DevPage.tsx). */
export const DEV_ROUTES = '#/dev/';

/** Loaded only when a developer route is opened, so the app does not carry the pages. */
const DevPage = lazy(() => import('./dev/DevPage').then((module) => ({ default: module.DevPage })));

export function App({ services }: { services: Services }) {
  const settings = useSettings(services.settings);
  const locale = resolveLocale(settings.locale, services.systemLanguages);
  const translator = useMemo(() => createTranslator(locale), [locale]);
  const route = useSyncExternalStore(subscribeToHash, () => window.location.hash);
  const devPages = useDevPages(services);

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
          {devPages && route.startsWith(DEV_ROUTES) ? (
            <Suspense fallback={null}>
              <DevPage route={route}>
                <Root />
              </DevPage>
            </Suspense>
          ) : (
            <Root />
          )}
        </HighlightingContext>
      </I18nContext>
    </ServicesContext>
  );
}

/**
 * Whether this build shows the developer pages: one that is not packaged, as the main
 * process answers for the test hooks (main/test-hooks.ts). An installed app never does.
 */
function useDevPages(services: Services): boolean {
  const [allowed, setAllowed] = useState(false);
  useEffect(() => {
    services.bridge.app.testHooks().then(setAllowed, (error: unknown) => {
      console.error('Could not ask whether to show the developer pages', error);
    });
  }, [services]);
  return allowed;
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

function subscribeToHash(listener: () => void): () => void {
  window.addEventListener('hashchange', listener);
  return () => window.removeEventListener('hashchange', listener);
}
