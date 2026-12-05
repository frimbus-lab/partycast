// Updates (ADR 0014): this version, the channel, the last check and the newest version
// with its release notes, "Check for updates", the button for what comes next ("Update",
// "Restart to update" or, where the app cannot install itself, "Download"), and the
// "Update automatically" switch. The release notes open on GitHub, where they are kept.

import type { UpdateStatus } from '../../shared/updates';
import { useServices } from '../app/services';
import { useI18n } from '../i18n/context';
import type { Translate } from '../i18n/types';
import { FieldError } from '../settings/FieldError';
import { useSettingChange } from '../settings/useSettingChange';
import { Switch } from '../ui/controls';
import { useUpdateStatus } from './background';
import { UpdateActions } from './UpdateActions';

export function UpdatesSection() {
  const { t } = useI18n();
  const { updates } = useServices();
  const status = useUpdateStatus(updates);
  return (
    <>
      <p className="user-settings__lede">{t('updates.lede')}</p>
      <UpdateFacts status={status} />
      <section className="user-settings__group" aria-live="polite" data-setting="checkUpdates">
        <p className={status.problem ? 'note note--error' : 'note'}>{statusLine(t, status)}</p>
        <UpdateActions status={status} />
      </section>
      <AutomaticSwitch status={status} />
    </>
  );
}

function UpdateFacts({ status }: { status: UpdateStatus }) {
  const { t, locale } = useI18n();
  const checked =
    status.checkedAt === null
      ? t('updates.never')
      : new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(
          status.checkedAt,
        );
  return (
    <dl className="user-settings__facts update-facts">
      <dt>{t('updates.version')}</dt>
      <dd>{status.version}</dd>
      <dt>{t('updates.channel')}</dt>
      <dd>{t('updates.stable')}</dd>
      <dt>{t('updates.lastChecked')}</dt>
      <dd>{checked}</dd>
      {status.latest === null ? null : <LatestFact version={status.latest} />}
    </dl>
  );
}

/** The newest version, and its release notes on GitHub. */
function LatestFact({ version }: { version: string }) {
  const { t } = useI18n();
  const { updates } = useServices();
  return (
    <>
      <dt>{t('updates.latest')}</dt>
      <dd>
        {version}{' '}
        <button
          type="button"
          className="button button--small button--quiet"
          onClick={() => void updates.openReleaseNotes()}
        >
          {t('updates.releaseNotes')}
        </button>
      </dd>
    </>
  );
}

/** One line on where the update stands. */
export function statusLine(t: Translate, status: UpdateStatus): string {
  const version = status.latest ?? '';
  if (status.mode === 'none') {
    return t('updates.development');
  }
  if (status.mode === 'unavailable') {
    return t('updates.unavailable');
  }
  switch (status.phase) {
    case 'checking':
      return t('updates.checking');
    case 'downloading':
      return t('updates.downloading', { version, percent: status.percent ?? 0 });
    case 'ready':
      return status.problem === 'install'
        ? t('updates.installFailed', { version })
        : t('updates.ready', { version });
    case 'installing':
      return t('updates.installing');
    default:
      return restingLine(t, status);
  }
}

function restingLine(t: Translate, status: UpdateStatus): string {
  if (status.problem === 'check') {
    return t('updates.checkFailed');
  }
  if (status.problem === 'download') {
    return t('updates.downloadFailed');
  }
  if (status.latest !== null) {
    return t('updates.available', { version: status.latest });
  }
  return status.phase === 'upToDate' ? t('updates.upToDate') : '';
}

/**
 * Automatic updates where the app installs them; on macOS and from a Linux package, how
 * updating goes instead.
 */
function AutomaticSwitch({ status }: { status: UpdateStatus }) {
  const { t } = useI18n();
  const { settings, failed, change } = useSettingChange();
  if (status.mode === 'manual') {
    return <p className="field-hint">{t('updates.manualMac')}</p>;
  }
  if (status.mode === 'package') {
    return <p className="field-hint">{t('updates.manualPackage')}</p>;
  }
  if (status.mode === 'unavailable') {
    return null;
  }
  return (
    <div className="user-settings__field" data-setting="automaticUpdates">
      <label className="setting-toggle" htmlFor="settings-automatic">
        <Switch
          id="settings-automatic"
          checked={settings.updates.automatic}
          disabled={status.mode === 'none'}
          aria-describedby="settings-automatic-hint"
          onChange={({ target }) => change({ updates: { automatic: target.checked } })}
        />
        {t('updates.automatic')}
      </label>
      <p id="settings-automatic-hint" className="field-hint">
        {t('updates.automaticHint')}
      </p>
      {failed ? <FieldError text={t('updates.failed')} /> : null}
    </div>
  );
}
