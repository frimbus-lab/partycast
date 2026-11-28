// The server's version in the server settings, and for those who may see it (chat.md §7),
// whether a newer release exists, with its release notes and the update guide. A server
// that predates the version endpoint, or fails to answer, shows nothing here.

import type { ServerVersion } from '@partycast/protocol';
import { useEffect, useState } from 'react';

import { useServices } from '../app/services';
import type { RestClient } from '../connection/rest';
import { useI18n } from '../i18n/context';
import { fetchServerVersion } from './api';
import { releaseNotesUrl, UPDATE_GUIDE_URL } from './releases';

/** The server's answer, or `undefined` until it comes or when there is none. */
export function useServerVersion(rest: RestClient): ServerVersion | undefined {
  const [version, setVersion] = useState<ServerVersion>();
  useEffect(() => {
    let current = true;
    fetchServerVersion(rest).then(
      (result) => {
        if (current && result.ok) {
          setVersion(result.value);
        }
      },
      () => undefined,
    );
    return () => {
      current = false;
    };
  }, [rest]);
  return version;
}

export function ServerVersionNote({ rest }: { rest: RestClient }) {
  const { t } = useI18n();
  const version = useServerVersion(rest);
  if (!version) {
    return null;
  }
  const latest = version.updateAvailable ? version.latest : undefined;
  const notes = latest && releaseNotesUrl(latest);
  return (
    <>
      <p className="field-hint">{t('admin.settings.version', { version: version.current })}</p>
      {latest && notes ? <UpdateNote latest={latest} notes={notes} /> : null}
    </>
  );
}

/** A newer release, with links that open in the system browser. */
function UpdateNote({ latest, notes }: { latest: string; notes: string }) {
  const { t } = useI18n();
  const { bridge } = useServices();
  const open = (url: string) => () => {
    bridge.app.openExternal(url).catch((error: unknown) => {
      console.error('Could not open a link', error);
    });
  };
  return (
    <p className="note settings__update" role="status">
      {t('admin.settings.updateAvailable', { version: latest })}{' '}
      <button type="button" className="text-button" onClick={open(notes)}>
        {t('admin.settings.releaseNotes')}
      </button>{' '}
      <button type="button" className="text-button" onClick={open(UPDATE_GUIDE_URL)}>
        {t('admin.settings.updateGuide')}
      </button>
    </p>
  );
}
