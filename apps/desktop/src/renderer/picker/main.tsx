// The share picker window's page (main/capture.ts): asks the main process what to show,
// in the app's language and look, and answers with the person's choice.

import '@fontsource-variable/figtree';
import '../styles/tokens.css';
import '../styles/base.css';
import '../styles/primitives.css';
import '../styles/voice.css';
import '../styles/picker.css';

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import type { PickerApi } from '../../shared/capture';
import { applyAppearance } from '../appearance/useAppearance';
import { I18nContext } from '../i18n/context';
import { createTranslator } from '../i18n/translate';
import { SharePicker } from './SharePicker';

declare global {
  interface Window {
    /** The share picker's bridge (preload/picker.ts). */
    readonly picker: PickerApi;
  }
}

const { picker } = window;
const root = document.getElementById('root');

picker
  .request()
  .then((request) => {
    if (!root) {
      throw new Error('Missing #root element');
    }
    applyAppearance(document.documentElement, request.theme, request.appearance, []);
    const translator = createTranslator(request.locale);
    document.documentElement.lang = request.locale;
    document.title = translator.t('voice.picker.title');
    const choose = (choice: Parameters<PickerApi['choose']>[0]) => {
      picker.choose(choice).catch((error: unknown) => console.error('Could not answer', error));
    };
    createRoot(root).render(
      <StrictMode>
        <I18nContext value={translator}>
          <SharePicker request={request} choose={choose} />
        </I18nContext>
      </StrictMode>,
    );
  })
  .catch((error: unknown) => console.error('Could not open the share picker', error));
