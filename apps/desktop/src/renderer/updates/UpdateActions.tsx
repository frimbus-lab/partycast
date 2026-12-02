// The Updates section's buttons: "Check for updates", and the next step when there is
// one: "Update", "Restart to update", or "Download" where the app cannot install itself;
// where it cannot even check, the releases page.

import { installsByHand, type UpdateStatus } from '../../shared/updates';
import { useServices } from '../app/services';
import { useI18n } from '../i18n/context';

/** The label of the next step, or `undefined` when there is none. */
type Step = 'updates.restart' | 'updates.download' | 'updates.update';

export function nextStep(status: UpdateStatus): Step | undefined {
  if (status.phase === 'ready') {
    return 'updates.restart';
  }
  if (status.phase !== 'available') {
    return undefined;
  }
  return installsByHand(status.mode) ? 'updates.download' : 'updates.update';
}

export function UpdateActions({ status }: { status: UpdateStatus }) {
  const { t } = useI18n();
  const { updates } = useServices();
  if (status.mode === 'unavailable') {
    return <ReleasesButton />;
  }
  const working = ['checking', 'downloading', 'installing'].includes(status.phase);
  const step = nextStep(status);
  return (
    <div className="user-settings__actions">
      {step === undefined ? null : (
        <button
          type="button"
          className="button button--small"
          disabled={working}
          onClick={() => void updates.update()}
        >
          {t(step)}
        </button>
      )}
      <button
        type="button"
        className="button button--small button--quiet"
        disabled={working || status.mode === 'none'}
        onClick={() => void updates.check()}
      >
        {t('updates.check')}
      </button>
    </div>
  );
}

/** Where the app cannot check: the releases page, to download a new version by hand. */
function ReleasesButton() {
  const { t } = useI18n();
  const { updates } = useServices();
  return (
    <button
      type="button"
      className="button button--small"
      onClick={() => void updates.openReleaseNotes()}
    >
      {t('updates.openReleases')}
    </button>
  );
}
