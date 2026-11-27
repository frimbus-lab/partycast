// One's profile on one server (ADR 0011, profiles.md §4): it follows the default
// profile, or has its own nickname and picture. Following the default again sends it at
// once (profile/sync.ts), and says so here if the server refused it; one's own nickname
// and picture go to this server only.

import type { Member } from '@partycast/protocol';
import { type FormEvent, useId, useState, useSyncExternalStore } from 'react';

import { checkNickname, MAX_NICKNAME_LENGTH } from '../../shared/nickname';
import { useServices } from '../app/services';
import { TextField } from '../app/TextField';
import type { RestResult } from '../connection/rest';
import { useI18n } from '../i18n/context';
import { failureMessage } from '../i18n/failures';
import { nicknameMessage } from '../join/useJoin';
import { FieldError } from '../settings/FieldError';
import { Avatar } from '../shell/Avatar';
import { useSettings } from '../store/hooks';
import type { ServerConnection } from '../store/server-connection';
import { Dialog } from '../ui/Dialog';
import { pngBlob, removeMyPicture, setMyPicture, updateMe } from './api';
import { followsDefault, setFollows } from './custom';
import { usePicturePick } from './usePicturePick';

interface ServerProfileProps {
  readonly connection: ServerConnection;
  close(): void;
}

export function ServerProfileDialog({ connection, close }: ServerProfileProps) {
  const { t } = useI18n();
  const { settings } = useServices();
  const { profile } = useSettings(settings);
  const { origin, name } = connection.server;
  const follows = followsDefault(profile, origin);
  const title = t('profile.title', { server: name });
  return (
    <Dialog options={{ label: title, close, className: 'server-profile' }}>
      <h2 className="dialog__title">{title}</h2>
      <FollowChoice origin={origin} follows={follows} />
      {follows ? <Following origin={origin} /> : <OwnProfile connection={connection} />}
      <div className="button-row dialog__buttons">
        <button type="button" className="button button--small" onClick={close}>
          {t('profile.done')}
        </button>
      </div>
    </Dialog>
  );
}

/** Follow the default profile, or have one's own here. */
function FollowChoice({ origin, follows }: { origin: string; follows: boolean }) {
  const { t } = useI18n();
  const { settings } = useServices();
  const name = useId();
  const choose = (value: boolean) => {
    setFollows(settings, origin, value).catch((error: unknown) => {
      console.error('Could not change which profile the server shows', error);
    });
  };
  return (
    <fieldset className="server-profile__choice">
      <legend className="visually-hidden">{t('profile.choice')}</legend>
      <label>
        <input type="radio" name={name} checked={follows} onChange={() => choose(true)} />
        {t('profile.followDefault')}
      </label>
      <label>
        <input type="radio" name={name} checked={!follows} onChange={() => choose(false)} />
        {t('profile.ownProfile')}
      </label>
    </fieldset>
  );
}

/** What following means here, and why the default did not reach this server, if so. */
function Following({ origin }: { origin: string }) {
  const { t } = useI18n();
  const { profileSync } = useServices();
  const failure = useSyncExternalStore(profileSync.subscribe, () => profileSync.failure(origin));
  return (
    <>
      <p className="field-hint">{t('profile.followsHint')}</p>
      {failure ? (
        <FieldError text={t('profile.syncFailed', { reason: failureMessage(t, failure) })} />
      ) : null}
    </>
  );
}

/** This server's own nickname and picture, sent to it directly. */
function OwnProfile({ connection }: { connection: ServerConnection }) {
  const me = useSyncExternalStore(connection.subscribe, () => connection.getState().me);
  return (
    <div className="server-profile__own">
      <NicknameForm connection={connection} nickname={me?.nickname ?? ''} />
      <OwnPicture connection={connection} me={me} />
    </div>
  );
}

/** A change sent to the server, and why the last one failed. */
function useServerChange() {
  const { t } = useI18n();
  const [failure, setFailure] = useState<string>();
  const send = async (run: () => Promise<RestResult<Member>>) => {
    setFailure(undefined);
    try {
      const result = await run();
      setFailure(result.ok ? undefined : failureMessage(t, result));
      return result.ok;
    } catch (error) {
      console.error('Could not change the profile on this server', error);
      setFailure(t('profile.failed'));
      return false;
    }
  };
  return { send, failure };
}

/** Choosing a picture for this server, or removing it. */
function usePictureChange(connection: ServerConnection) {
  const { pick, problem } = usePicturePick();
  const { send, failure } = useServerChange();
  const choose = async () => {
    const png = await pick();
    if (png) {
      await send(() => setMyPicture(connection.rest, pngBlob(png)));
    }
  };
  const remove = () => send(() => removeMyPicture(connection.rest));
  return { choose, remove, problem, failure };
}

function OwnPicture({ connection, me }: { connection: ServerConnection; me: Member | undefined }) {
  const { t } = useI18n();
  const change = usePictureChange(connection);
  return (
    <div className="server-profile__picture">
      <Avatar name={me?.nickname ?? ''} presence="online" picture={me?.avatar} />
      <div className="button-row">
        <button type="button" className="button button--small" onClick={() => void change.choose()}>
          {t('settings.profile.choosePicture')}
        </button>
        {me?.avatar ? (
          <button
            type="button"
            className="button button--small button--quiet"
            onClick={() => void change.remove()}
          >
            {t('settings.profile.removePicture')}
          </button>
        ) : null}
      </div>
      {change.problem ? (
        <FieldError text={t(`settings.profile.pictureProblem.${change.problem}`)} />
      ) : null}
      {change.failure ? <FieldError text={change.failure} /> : null}
    </div>
  );
}

/** The nickname being edited, and sending it as joining would. */
function useNicknameChange(connection: ServerConnection, nickname: string) {
  const { t } = useI18n();
  const [draft, setDraft] = useState(nickname);
  const [invalid, setInvalid] = useState<string>();
  const [saved, setSaved] = useState(false);
  const { send, failure } = useServerChange();
  const save = async (event: FormEvent) => {
    event.preventDefault();
    setSaved(false);
    const check = checkNickname(draft);
    setInvalid(check.ok ? undefined : nicknameMessage(t, check));
    if (check.ok) {
      setSaved(await send(() => updateMe(connection.rest, { nickname: check.nickname })));
    }
  };
  return { draft, setDraft, error: invalid ?? failure, saved, save };
}

function NicknameForm({
  connection,
  nickname,
}: {
  connection: ServerConnection;
  nickname: string;
}) {
  const { t } = useI18n();
  const form = useNicknameChange(connection, nickname);
  return (
    <form className="user-settings__field" onSubmit={(event) => void form.save(event)} noValidate>
      <TextField
        text={{ label: t('profile.nickname'), hint: t('profile.nicknameHint'), error: form.error }}
        input={{
          id: 'server-profile-nickname',
          className: 'text-input',
          value: form.draft,
          onChange: (event) => form.setDraft(event.target.value),
          maxLength: MAX_NICKNAME_LENGTH * 4,
          autoComplete: 'nickname',
          spellCheck: false,
        }}
      />
      <div className="button-row">
        <button type="submit" className="button button--primary button--small">
          {t('settings.profile.save')}
        </button>
        <p className="field-hint" role="status">
          {form.saved ? t('profile.saved') : ''}
        </p>
      </div>
    </form>
  );
}
