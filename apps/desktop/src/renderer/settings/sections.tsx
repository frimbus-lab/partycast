// The sections of the User Settings that fit in a few lines each: appearance, the voice
// placeholder, keybinds, language and advanced. My Profile and Notifications have their
// own files.

import { useState } from 'react';

import { SETTINGS_VERSION, THEME_CHOICES } from '../../shared/settings';
import type { SettingsSection } from '../app/overlays';
import { useServices } from '../app/services';
import { useI18n } from '../i18n/context';
import { isLocaleChoice, systemLocale } from '../i18n/locale';
import { LOCALES } from '../i18n/translate';
import { ShortcutList } from '../keyboard/ShortcutList';
import { FieldError } from './FieldError';
import { NotificationsSection } from './NotificationsSection';
import { ProfileSection } from './ProfileSection';
import { useSettingChange } from './useSettingChange';

export function SectionBody({ section, mac }: { section: SettingsSection; mac: boolean }) {
  switch (section) {
    case 'profile':
      return <ProfileSection />;
    case 'appearance':
      return <AppearanceSection />;
    case 'voice':
      return <Lede text="settings.voice.later" />;
    case 'notifications':
      return <NotificationsSection />;
    case 'keybinds':
      return (
        <>
          <Lede text="settings.keybinds.lede" />
          <ShortcutList mac={mac} />
        </>
      );
    case 'language':
      return <LanguageSection />;
    default:
      return <AdvancedSection />;
  }
}

function Lede({ text }: { text: 'settings.voice.later' | 'settings.keybinds.lede' }) {
  const { t } = useI18n();
  return <p className="user-settings__lede">{t(text)}</p>;
}

function AppearanceSection() {
  const { t } = useI18n();
  const { settings, failed, change } = useSettingChange();
  return (
    <fieldset className="user-settings__fieldset">
      <legend className="field-label">{t('settings.appearance.theme')}</legend>
      <div className="choice-cards">
        {THEME_CHOICES.map((theme) => (
          <label key={theme} className="choice-card">
            <input
              type="radio"
              name="theme"
              value={theme}
              checked={settings.theme === theme}
              onChange={() => change({ theme })}
            />
            <span className={`choice-card__sample choice-card__sample--${theme}`} />
            <span>{t(`settings.appearance.${theme}`)}</span>
          </label>
        ))}
      </div>
      {failed ? <FieldError text={t('settings.appearance.failed')} /> : null}
    </fieldset>
  );
}

function LanguageSection() {
  const { t } = useI18n();
  const { systemLanguages } = useServices();
  const { settings, failed, change } = useSettingChange();
  const system = t(`languages.${systemLocale(systemLanguages)}`);
  return (
    <div className="user-settings__field">
      <label className="field-label" htmlFor="settings-language">
        {t('settings.language.label')}
      </label>
      <select
        id="settings-language"
        className="select"
        value={settings.locale}
        onChange={({ target }) => isLocaleChoice(target.value) && change({ locale: target.value })}
      >
        <option value="system">{t('settings.language.system', { language: system })}</option>
        {LOCALES.map((choice) => (
          <option key={choice} value={choice} lang={choice}>
            {t(`languages.${choice}`)}
          </option>
        ))}
      </select>
      {failed ? <FieldError text={t('settings.language.failed')} /> : null}
    </div>
  );
}

function AdvancedSection() {
  const { t } = useI18n();
  return (
    <>
      <LogsGroup />
      <section className="user-settings__group" aria-labelledby="settings-about">
        <h2 id="settings-about" className="user-settings__subheading">
          {t('settings.advanced.about')}
        </h2>
        <dl className="user-settings__facts">
          <dt>{t('settings.advanced.version')}</dt>
          <dd>{SETTINGS_VERSION}</dd>
        </dl>
      </section>
    </>
  );
}

/** Opens the logs folder, for a bug report. */
function LogsGroup() {
  const { t } = useI18n();
  const { bridge } = useServices();
  const [failed, setFailed] = useState(false);
  const openLogs = () =>
    bridge.app.openLogs().then(
      (opened) => setFailed(!opened),
      () => setFailed(true),
    );
  return (
    <section className="user-settings__group" aria-labelledby="settings-logs">
      <h2 id="settings-logs" className="user-settings__subheading">
        {t('settings.advanced.logs')}
      </h2>
      <p className="field-hint">{t('settings.advanced.logsHint')}</p>
      <button type="button" className="button button--small" onClick={openLogs}>
        {t('settings.advanced.openLogs')}
      </button>
      {failed ? <FieldError text={t('settings.advanced.logsFailed')} /> : null}
    </section>
  );
}
