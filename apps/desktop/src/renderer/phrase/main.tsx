// The secure window's page (main/phrase/secure-window.ts): the recovery phrase's words,
// shown and typed here alone, in the app's language and look. Nothing is copied: copying
// and cutting are refused in the whole page, and fields keep no history.

import '@fontsource-variable/figtree';
import '../styles/tokens.css';
import '../styles/base.css';
import '../styles/phrase.css';

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import type { PhraseWindowApi } from '../../shared/phrase-window';
import { applyAppearance } from '../appearance/useAppearance';
import { I18nContext } from '../i18n/context';
import { createTranslator } from '../i18n/translate';
import { PhraseWindow } from './PhraseWindow';

declare global {
  interface Window {
    /** The secure window's bridge (preload/phrase.ts). */
    readonly phrase: PhraseWindowApi;
  }
}

const { phrase } = window;
const root = document.getElementById('root');
for (const event of ['copy', 'cut', 'dragstart'] as const) {
  document.addEventListener(event, (refused) => refused.preventDefault());
}

phrase
  .look()
  .then((look) => {
    if (!root) {
      throw new Error('Missing #root element');
    }
    applyAppearance(document.documentElement, look.theme, look.appearance, []);
    const translator = createTranslator(look.locale);
    document.documentElement.lang = look.locale;
    document.title = translator.t('phrase.title');
    createRoot(root).render(
      <StrictMode>
        <I18nContext value={translator}>
          <PhraseWindow api={phrase} />
        </I18nContext>
      </StrictMode>,
    );
  })
  .catch((error: unknown) => console.error('Could not open the secure window', error));
