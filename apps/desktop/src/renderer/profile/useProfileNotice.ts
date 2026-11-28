// What the person should know about the picture they chose when joining a server, until
// they dismiss it (profiles.md §4).

import { useSyncExternalStore } from 'react';

import { isConfirmed, type ProfileSettings } from '../../shared/settings';
import { useServices } from '../app/services';
import { useI18n } from '../i18n/context';
import { useSettings } from '../store/hooks';
import type { ServerConnection } from '../store/server-connection';
import type { ProfileNotice } from './sync';

export function useProfileNotice(connection: ServerConnection) {
  const { t } = useI18n();
  const { profileSync, settings } = useServices();
  const { profile } = useSettings(settings);
  const { origin, name } = connection.server;
  const notice = useSyncExternalStore(profileSync.subscribe, () => profileSync.notice(origin));
  return {
    text: notice && t(`profile.${noticeKey(notice, profile)}`, { server: name }),
    dismiss: () => profileSync.dismiss(origin),
  };
}

/** A refused picture leaves the default to stand in: which, if any, it says. */
function noticeKey(notice: ProfileNotice, profile: ProfileSettings) {
  if (notice !== 'pictureRefused') {
    return notice;
  }
  if (!isConfirmed(profile, 'picture')) {
    return 'pictureRefusedPaused';
  }
  return profile.picture ? 'pictureRefused' : 'pictureRefusedNone';
}
