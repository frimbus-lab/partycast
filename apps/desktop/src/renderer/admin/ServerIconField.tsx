// The server's icon in the settings, for admins and owners (chat.md §8): the icon or the
// name's initials, a way to choose a picture, which is cropped to a square and scaled as
// a member's picture is, and a way to remove it. Everyone sees the change through
// `serverUpdated`, this view included.

import { ImagePlus, Trash2 } from 'lucide-react';

import { useI18n } from '../i18n/context';
import { failureMessage } from '../i18n/failures';
import { pngBlob, uploadPicture } from '../profile/api';
import { PictureProblem } from '../profile/PictureProblem';
import { usePicturePick } from '../profile/usePicturePick';
import { ServerIcon } from '../shell/ServerIcon';
import { Icon } from '../ui/Icon';
import { removeServerIcon, setServerIcon } from './api';
import { FailureNote } from './Feedback';
import type { TabProps } from './server';
import { useRequest } from './useRequest';

export function ServerIconField({ server }: TabProps) {
  const { t } = useI18n();
  const { connection, state } = server;
  const icon = state.server.icon;
  const change = useIconChange(server);
  return (
    <fieldset className="server-icon-field">
      <legend className="visually-hidden">{t('admin.settings.icon')}</legend>
      <ServerIcon
        origin={connection.server.origin}
        name={connection.server.name}
        icon={icon}
        className="server-icon-field__preview"
      />
      <div className="button-row">
        <button
          type="button"
          className="button button--small"
          disabled={change.pending}
          onClick={change.choose}
        >
          <Icon icon={ImagePlus} size="sm" />
          {t(
            change.pending
              ? 'admin.settings.iconSaving'
              : icon
                ? 'admin.settings.iconChange'
                : 'admin.settings.iconAdd',
          )}
        </button>
        {icon ? (
          <button
            type="button"
            className="button button--small button--quiet"
            disabled={change.pending}
            onClick={change.remove}
          >
            <Icon icon={Trash2} size="sm" />
            {t('admin.settings.iconRemove')}
          </button>
        ) : null}
      </div>
      <p className="field-hint">{t('admin.settings.iconHint')}</p>
      <PictureProblem problem={change.problem} />
      <FailureNote text={change.refused} />
    </fieldset>
  );
}

/** Choosing, uploading and setting an icon, or removing it, one request at a time. */
function useIconChange({ connection }: TabProps['server']) {
  const { t } = useI18n();
  const { pick, problem } = usePicturePick();
  const request = useRequest();
  const { rest } = connection;
  const choose = async () => {
    const png = await pick();
    if (png) {
      request.run(async () => {
        const uploaded = await uploadPicture(rest, pngBlob(png));
        return uploaded.ok ? setServerIcon(rest, uploaded.value) : uploaded;
      }, ignore);
    }
  };
  const remove = () => request.run(() => removeServerIcon(rest), ignore);
  const refused =
    request.failure &&
    t('admin.settings.iconFailed', { reason: failureMessage(t, request.failure) });
  return {
    choose: () =>
      void choose().catch((error: unknown) => console.error('Could not choose an icon', error)),
    remove,
    problem,
    refused,
    pending: request.pending,
  };
}

/** The new icon arrives through `serverUpdated`, like everyone else's. */
const ignore = () => undefined;
