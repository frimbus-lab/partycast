// Updating at launch, as Discord shows it: the app's mark, then "Checking for updates…",
// "Downloading update 42%" with a bar and "Open now", or "Installing…".

import { useEffect, useState } from 'react';

import mark from '../../../build/icon.svg';
import type { UpdateStatus } from '../../shared/updates';
import { useI18n } from '../i18n/context';
import type { Translate } from '../i18n/types';

export interface UpdaterScreenProps {
  readonly initial: UpdateStatus;
  readonly onStatus: (listener: (status: UpdateStatus) => void) => () => void;
  /** "Open now": the app opens while the download carries on. */
  readonly skip: () => void;
}

export function UpdaterScreen({ initial, onStatus, skip }: UpdaterScreenProps) {
  const { t } = useI18n();
  const [status, setStatus] = useState(initial);
  useEffect(() => onStatus(setStatus), [onStatus]);
  const downloading = status.phase === 'downloading';
  return (
    <main className="updater">
      <img className="updater__mark" src={mark} alt="" width="96" height="96" />
      <p className="updater__name">{t('app.name')}</p>
      <p className="updater__status" role="status">
        {launchLine(t, status)}
      </p>
      <progress
        className="updater__bar"
        max={100}
        aria-label={launchLine(t, status)}
        {...(downloading ? { value: status.percent ?? 0 } : {})}
      />
      {downloading ? (
        <button type="button" className="updater__skip" onClick={skip}>
          {t('updates.launch.openNow')}
        </button>
      ) : null}
    </main>
  );
}

/** What the window says: checking, downloading, installing, or starting the app. */
export function launchLine(t: Translate, status: UpdateStatus): string {
  switch (status.phase) {
    case 'downloading':
      return t('updates.launch.downloading', { percent: status.percent ?? 0 });
    case 'ready':
    case 'installing':
      return t('updates.launch.installing');
    case 'idle':
    case 'checking':
      return t('updates.launch.checking');
    default:
      return t('app.starting');
  }
}
