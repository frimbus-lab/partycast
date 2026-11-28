// The updater window's page (main/updates/window.ts): updating at launch, in the app's
// language and look, following the status the main process sends.

import '@fontsource-variable/figtree';
import '../styles/tokens.css';
import '../styles/base.css';
import '../styles/updater.css';

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import type { UpdaterWindowApi } from '../../shared/updater-window';
import { applyAppearance } from '../appearance/useAppearance';
import { I18nContext } from '../i18n/context';
import { createTranslator } from '../i18n/translate';
import { UpdaterScreen } from './UpdaterScreen';

declare global {
  interface Window {
    /** The updater window's bridge (preload/updater.ts). */
    readonly updater: UpdaterWindowApi;
  }
}

const { updater } = window;
const root = document.getElementById('root');

updater
  .request()
  .then((request) => {
    if (!root) {
      throw new Error('Missing #root element');
    }
    applyAppearance(document.documentElement, request.theme, request.appearance, []);
    const translator = createTranslator(request.locale);
    document.documentElement.lang = request.locale;
    document.title = translator.t('app.name');
    createRoot(root).render(
      <StrictMode>
        <I18nContext value={translator}>
          <UpdaterScreen
            initial={request.status}
            onStatus={updater.onStatus}
            skip={() => {
              updater.skip().catch((error: unknown) => console.error('Could not open now', error));
            }}
          />
        </I18nContext>
      </StrictMode>,
    );
  })
  .catch((error: unknown) => console.error('Could not open the updater window', error));
