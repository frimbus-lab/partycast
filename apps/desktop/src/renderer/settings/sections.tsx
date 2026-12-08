// The sections of the User Settings that fit in a few lines each: keybinds, language
// and advanced. The others have their own files.

import { useState } from 'react';

import { SETTINGS_VERSION } from '../../shared/settings';
import type { SettingsSection } from '../app/overlays';
import { useServices } from '../app/services';
import { useIdentityStatus } from '../app/useIdentityStatus';
import { AppearanceSection } from '../appearance/AppearanceSection';
import { VoiceSection } from '../devices/VoiceSection';
import { useI18n } from '../i18n/context';
import { isLocaleChoice, systemLocale } from '../i18n/locale';
import { LOCALES } from '../i18n/translate';
import { ShortcutList } from '../keyboard/ShortcutList';
import { DevicesSection } from '../my-devices/DevicesSection';
import { PhraseGroup } from '../my-phrase/PhraseGroup';
import { Button } from '../ui/buttons';
import { Select } from '../ui/controls';
import { Field, FieldError } from '../ui/fields';
import { useUpdateStatus } from '../updates/background';
import { UpdatesSection } from '../updates/UpdatesSection';
import { WindowSection } from '../updates/WindowSection';
import { NotificationsSection } from './NotificationsSection';
import { ProfileSection } from './ProfileSection';
import { useSettingChange } from './useSettingChange';

export function SectionBody({ section, mac }: { section: SettingsSection; mac: boolean }) {
  switch (section) {
    case 'profile':
      return <ProfileSection />;
    case 'devices':
      return <DevicesSection />;
    case 'appearance':
      return <AppearanceSection />;
    case 'voice':
      return <VoiceSection />;
    case 'notifications':
      return <NotificationsSection />;
    case 'keybinds':
      return (
        <>
          <Lede text="settings.keybinds.lede" />
          <div data-setting="shortcuts" tabIndex={-1}>
            <ShortcutList mac={mac} />
          </div>
        </>
      );
    case 'language':
      return <LanguageSection />;
    case 'window':
      return <WindowSection />;
    case 'updates':
      return <UpdatesSection />;
    default:
      return <AdvancedSection />;
  }
}

function Lede({ text }: { text: 'settings.keybinds.lede' }) {
  const { t } = useI18n();
  return <p className="user-settings__lede">{t(text)}</p>;
}

function LanguageSection() {
  const { t } = useI18n();
  const { systemLanguages } = useServices();
  const { settings, failed, change } = useSettingChange();
  const system = t(`languages.${systemLocale(systemLanguages)}`);
  return (
    <div className="user-settings__field" data-setting="language">
      <Field id="settings-language" label={t('settings.language.label')}>
        <Select
          id="settings-language"
          value={settings.locale}
          onChange={({ target }) =>
            isLocaleChoice(target.value) && change({ locale: target.value })
          }
        >
          <option value="system">{t('settings.language.system', { language: system })}</option>
          {LOCALES.map((choice) => (
            <option key={choice} value={choice} lang={choice}>
              {t(`languages.${choice}`)}
            </option>
          ))}
        </Select>
      </Field>
      {failed ? <FieldError text={t('settings.language.failed')} /> : null}
    </div>
  );
}

function AdvancedSection() {
  return (
    <>
      <IdentityGroup />
      <LogsGroup />
      <AboutGroup />
    </>
  );
}

/** How this device keeps the identity: the keyring notice's lasting place, once dismissed. */
function IdentityGroup() {
  const { t } = useI18n();
  const identity = useIdentityStatus();
  if (identity.state === 'loading') {
    return null;
  }
  const key =
    identity.state === 'failed'
      ? 'identityFailed'
      : identity.value.protection === 'os'
        ? 'identityProtected'
        : 'identityUnprotected';
  return (
    <section className="user-settings__group" aria-labelledby="settings-identity">
      <h2 id="settings-identity" className="user-settings__subheading">
        {t('settings.advanced.identity')}
      </h2>
      <p className={key === 'identityProtected' ? 'field-hint' : 'note note--warning'}>
        {t(`settings.advanced.${key}`)}
      </p>
      <PhraseGroup />
    </section>
  );
}

/**
 * The app's version, as people quote it in a bug report, and in small print the version
 * of the settings file's format, which only matters when moving that file around.
 */
function AboutGroup() {
  const { t } = useI18n();
  const { updates } = useServices();
  const { version } = useUpdateStatus(updates);
  return (
    <section
      className="user-settings__group"
      aria-labelledby="settings-about"
      data-setting="version"
      tabIndex={-1}
    >
      <h2 id="settings-about" className="user-settings__subheading">
        {t('settings.advanced.about')}
      </h2>
      <dl className="user-settings__facts">
        <dt>{t('settings.advanced.version')}</dt>
        <dd>{version === '' ? t('settings.advanced.versionUnknown') : version}</dd>
      </dl>
      <p className="field-hint">
        {t('settings.advanced.settingsFormat', { version: SETTINGS_VERSION })}
      </p>
    </section>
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
    <section className="user-settings__group" aria-labelledby="settings-logs" data-setting="logs">
      <h2 id="settings-logs" className="user-settings__subheading">
        {t('settings.advanced.logs')}
      </h2>
      <p className="field-hint">{t('settings.advanced.logsHint')}</p>
      <Button small onClick={openLogs}>
        {t('settings.advanced.openLogs')}
      </Button>
      {failed ? <FieldError text={t('settings.advanced.logsFailed')} /> : null}
    </section>
  );
}
