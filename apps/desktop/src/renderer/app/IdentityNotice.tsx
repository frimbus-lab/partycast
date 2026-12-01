// Warns when the device seed has no OS keystore protection, or could not be read. On a
// system without a keyring the first is true for good, so it can be dismissed: the
// dismissal is a setting in the main process (ADR 0011), the notice then stays away, and
// is never announced again, while Advanced in the User Settings keeps saying so. An
// identity that could not be read cannot be dismissed: the app cannot work without it.

import { useI18n } from '../i18n/context';
import { useSettingChange } from '../settings/useSettingChange';
import { useIdentityStatus } from './useIdentityStatus';

export function IdentityNotice() {
  const { t } = useI18n();
  const identity = useIdentityStatus();
  const { settings, change } = useSettingChange();
  if (identity.state === 'loading') {
    return null;
  }
  if (identity.state === 'failed') {
    return (
      <p className="banner" role="alert">
        {t('identity.failed')}
      </p>
    );
  }
  if (identity.value.protection === 'os' || settings.notices.identityDismissed) {
    return null;
  }
  const dismiss = () => change({ notices: { ...settings.notices, identityDismissed: true } });
  return (
    <div className="banner banner--dismissible">
      <p role="alert">{t('identity.unprotected')}</p>
      <button type="button" className="text-button" onClick={() => void dismiss()}>
        {t('identity.dismiss')}
      </button>
    </div>
  );
}
