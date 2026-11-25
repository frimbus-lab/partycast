// Language and theme, saved per device. A disclosure rather than a modal, so it stays
// in the page's focus order.

import { useId, useState } from 'react';

import { useServices } from '../app/services';
import { useI18n } from '../i18n/context';
import { isLocaleChoice, systemLocale } from '../i18n/locale';
import { LOCALES } from '../i18n/translate';
import { usePreferences } from '../store/hooks';

export function PreferencesMenu() {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const panel = useId();
  return (
    <div className="preferences">
      <button
        type="button"
        className="icon-button"
        aria-label={t('preferences.open')}
        title={t('preferences.open')}
        aria-expanded={open}
        aria-controls={panel}
        onClick={() => setOpen(!open)}
      >
        <GearIcon />
      </button>
      <section
        id={panel}
        className="preferences__panel"
        hidden={!open}
        aria-label={t('preferences.title')}
      >
        <LanguageSelect id={`${panel}-language`} />
        <ThemeSelect id={`${panel}-theme`} />
        <button type="button" className="button button--small" onClick={() => setOpen(false)}>
          {t('preferences.close')}
        </button>
      </section>
    </div>
  );
}

function LanguageSelect({ id }: { id: string }) {
  const { t } = useI18n();
  const { preferences, systemLanguages } = useServices();
  const { locale } = usePreferences(preferences);
  const system = t(`languages.${systemLocale(systemLanguages)}`);
  return (
    <>
      <label className="field-label" htmlFor={id}>
        {t('preferences.language')}
      </label>
      <select
        id={id}
        className="select"
        value={locale}
        onChange={({ target }) =>
          isLocaleChoice(target.value) && preferences.update({ locale: target.value })
        }
      >
        <option value="system">{t('preferences.languageSystem', { language: system })}</option>
        {LOCALES.map((choice) => (
          <option key={choice} value={choice} lang={choice}>
            {t(`languages.${choice}`)}
          </option>
        ))}
      </select>
    </>
  );
}

function ThemeSelect({ id }: { id: string }) {
  const { t } = useI18n();
  const { preferences } = useServices();
  const { theme } = usePreferences(preferences);
  return (
    <>
      <label className="field-label" htmlFor={id}>
        {t('preferences.theme')}
      </label>
      <select
        id={id}
        className="select"
        value={theme}
        onChange={({ target }) =>
          preferences.update({ theme: target.value === 'light' ? 'light' : 'dark' })
        }
      >
        <option value="dark">{t('preferences.themeDark')}</option>
        <option value="light">{t('preferences.themeLight')}</option>
      </select>
    </>
  );
}

/** A cog: eight teeth around a hub, drawn in the button's text colour. */
function GearIcon() {
  return (
    <svg
      className="icon"
      viewBox="0 0 24 24"
      width="20"
      height="20"
      aria-hidden="true"
      focusable="false"
    >
      <path
        fill="currentColor"
        fillRule="evenodd"
        d="M10.3 2h3.4l.5 2.6c.6.2 1.2.5 1.7.9l2.5-.9 1.7 2.9-2 1.8c.1.6.1 1.2 0 1.8l2 1.8-1.7 2.9-2.5-.9c-.5.4-1.1.7-1.7.9l-.5 2.6h-3.4l-.5-2.6c-.6-.2-1.2-.5-1.7-.9l-2.5.9-1.7-2.9 2-1.8a6 6 0 0 1 0-1.8l-2-1.8 1.7-2.9 2.5.9c.5-.4 1.1-.7 1.7-.9zM12 8.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7z"
        transform="translate(0 1)"
      />
    </svg>
  );
}
