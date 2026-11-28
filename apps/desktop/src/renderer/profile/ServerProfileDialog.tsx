// One's profile on one server, field by field (ADR 0016, profiles.md §4). A field that
// follows the default says so and shows the default. A value given here is sent to the
// server, and the field becomes its own just before; if the server does not take it, the
// field follows the default again. A field of its own can follow the default again. The
// default reaches the server through profile/sync.ts, which says here if it was refused.
// While the default of a field was lost and not kept since, the field says it is paused,
// and the server keeps what it shows (ADR 0016).

import type { Member } from '@partycast/protocol';
import { type FormEvent, type ReactNode, useId, useState, useSyncExternalStore } from 'react';

import { checkNickname, MAX_NICKNAME_LENGTH } from '../../shared/nickname';
import { isConfirmed, type ProfileField } from '../../shared/settings';
import { useServices } from '../app/services';
import { TextField } from '../app/TextField';
import type { RestResult } from '../connection/rest';
import { useI18n } from '../i18n/context';
import { failureMessage } from '../i18n/failures';
import type { Translate } from '../i18n/types';
import { nicknameMessage } from '../join/useJoin';
import { FieldError } from '../settings/FieldError';
import { Avatar } from '../shell/Avatar';
import { useSettings } from '../store/hooks';
import type { ServerConnection } from '../store/server-connection';
import { Dialog } from '../ui/Dialog';
import { pngBlob, removeMyPicture, setMyPicture, updateMe } from './api';
import { isCustom, setCustom, undoCustom } from './custom';
import { PictureOrInitials } from './PictureOrInitials';
import { PictureProblem } from './PictureProblem';
import { useDefaultPicture } from './useDefaultPicture';
import { usePicturePick } from './usePicturePick';

interface ServerProfileProps {
  readonly connection: ServerConnection;
  close(): void;
}

export function ServerProfileDialog({ connection, close }: ServerProfileProps) {
  const { t } = useI18n();
  const me = useSyncExternalStore(connection.subscribe, () => connection.getState().me);
  const title = t('profile.title', { server: connection.server.name });
  return (
    <Dialog options={{ label: title, close, className: 'server-profile' }}>
      <h2 className="dialog__title">{title}</h2>
      <NicknameField connection={connection} me={me} />
      <PictureField connection={connection} me={me} />
      <SyncNotice origin={connection.server.origin} />
      <div className="button-row dialog__buttons">
        <button type="button" className="button button--small" onClick={close}>
          {t('profile.done')}
        </button>
      </div>
    </Dialog>
  );
}

interface FieldProps {
  readonly connection: ServerConnection;
  readonly me: Member | undefined;
}

/**
 * Whether `field` is this server's own, whether its default is paused, and making it the
 * server's own or following the default.
 */
function useField(origin: string, name: ProfileField) {
  const { settings, profileSync } = useServices();
  const { profile } = useSettings(settings);
  /** Says whether the change was stored. */
  const stored = (change: Promise<unknown>) =>
    change.then(
      () => true,
      (error: unknown) => {
        console.error('Could not change where a profile field comes from', error);
        return false;
      },
    );
  const change = (custom: boolean) => {
    if (name === 'picture') {
      profileSync.dropJoinPicture(origin);
    }
    return stored(setCustom(settings, origin, name, custom));
  };
  const undo = () => stored(undoCustom(settings, origin, name));
  const custom = isCustom(profile, origin, name);
  return { name, profile, custom, paused: !isConfirmed(profile, name), change, undo };
}

type Field = ReturnType<typeof useField>;

/** A field's heading, then what it shows and the ways to change it. */
function FieldSection({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section className="server-profile__field" aria-labelledby={id}>
      <h3 id={id} className="field-label">
        {title}
      </h3>
      {children}
    </section>
  );
}

function NicknameField({ connection, me }: FieldProps) {
  const { t } = useI18n();
  const field = useField(connection.server.origin, 'nickname');
  const [editing, setEditing] = useState(false);
  const shown = me?.nickname ?? '';
  const follows = followingNickname(t, field, shown);
  return (
    <FieldSection title={t('profile.nickname')}>
      {field.custom || editing ? (
        <NicknameForm
          form={{ connection, nickname: shown, field }}
          done={() => setEditing(false)}
        />
      ) : (
        <div className="button-row">
          <p className="field-hint">{follows}</p>
          <button type="button" className="button button--small" onClick={() => setEditing(true)}>
            {t('profile.setNickname')}
          </button>
        </div>
      )}
    </FieldSection>
  );
}

/** What a nickname that follows the default shows: the default, or why it does not. */
function followingNickname(t: Translate, field: Field, shown: string): string {
  if (field.paused) {
    return t('profile.nicknamePaused', { nickname: shown });
  }
  return field.profile.nickname
    ? t('profile.nicknameFollows', { nickname: field.profile.nickname })
    : t('profile.nicknameNoDefault', { nickname: shown });
}

function PictureField({ connection, me }: FieldProps) {
  const { t } = useI18n();
  const field = useField(connection.server.origin, 'picture');
  const change = usePictureChange(connection, field);
  const nickname = me?.nickname ?? '';
  return (
    <FieldSection title={t('profile.picture')}>
      <div className="server-profile__picture">
        {field.custom || field.paused ? (
          <Avatar name={nickname} presence="online" picture={me?.avatar} />
        ) : (
          <DefaultPicturePreview nickname={nickname} />
        )}
        <PictureButtons state={{ field, hasPicture: Boolean(me?.avatar) }} change={change} />
      </div>
      <PictureProblem problem={change.problem} />
      {change.failure ? <FieldError text={change.failure} /> : null}
    </FieldSection>
  );
}

/** The default picture, or the initials a server shows without one. */
function DefaultPicturePreview({ nickname }: { nickname: string }) {
  const { settings } = useServices();
  const url = useDefaultPicture(useSettings(settings).profile.picture);
  return <PictureOrInitials url={url} nickname={nickname} className="chip" />;
}

interface PictureButtonsProps {
  readonly state: { readonly field: Field; readonly hasPicture: boolean };
  readonly change: ReturnType<typeof usePictureChange>;
}

/**
 * Choosing a picture, and, for a picture of the server's own, removing it or following
 * the default again; that the default may be no picture at all is said on the button.
 */
function PictureButtons({ state: { field, hasPicture }, change }: PictureButtonsProps) {
  const { t } = useI18n();
  const reset = field.profile.picture ? t('profile.useDefault') : t('profile.useDefaultNone');
  return (
    <div className="button-row">
      <button type="button" className="button button--small" onClick={() => void change.choose()}>
        {field.custom ? t('settings.profile.choosePicture') : t('profile.choosePicture')}
      </button>
      {field.custom && hasPicture ? (
        <QuietButton label={t('settings.profile.removePicture')} onClick={change.remove} />
      ) : null}
      {field.custom ? (
        <QuietButton label={reset} onClick={() => field.change(false)} disabled={field.paused} />
      ) : (
        <p className="field-hint">{followingPicture(t, field)}</p>
      )}
      {field.custom && field.paused ? <PausedHint /> : null}
    </div>
  );
}

function followingPicture(t: Translate, field: Field): string {
  if (field.paused) {
    return t('profile.picturePaused');
  }
  return field.profile.picture ? t('profile.pictureFollows') : t('profile.pictureNoDefault');
}

/** Why a field of the server's own cannot follow the default again for now. */
function PausedHint() {
  const { t } = useI18n();
  return <p className="field-hint">{t('profile.defaultPaused')}</p>;
}

interface QuietButtonProps {
  readonly label: string;
  readonly disabled?: boolean;
  onClick(): unknown;
}

function QuietButton({ label, disabled = false, onClick }: QuietButtonProps) {
  return (
    <button
      type="button"
      className="button button--small button--quiet"
      disabled={disabled}
      onClick={() => void onClick()}
    >
      {label}
    </button>
  );
}

/** Why the default could not be sent to this server, if it could not. */
function SyncNotice({ origin }: { origin: string }) {
  const { t } = useI18n();
  const { profileSync } = useServices();
  const failure = useSyncExternalStore(profileSync.subscribe, () => profileSync.failure(origin));
  return failure ? (
    <FieldError text={t('profile.syncFailed', { reason: failureMessage(t, failure) })} />
  ) : null;
}

/**
 * Changes sent to the server, in its lane (lanes.ts), so they and the default the sync
 * sends there go one after the other, the last one winning; and why the last failed. A
 * value for a field that follows the default makes the field the server's own just before
 * it is sent, and lets it follow the default again if the server does not take it.
 */
function useServerChange(connection: ServerConnection, field: Field) {
  const { profileSync, settings } = useServices();
  const { attempt, failure, setFailure, fail } = useAttempt();
  const { origin } = connection.server;
  const inLane = (work: () => Promise<boolean>) => {
    setFailure(undefined);
    // A picture given here replaces one chosen when joining that still waits.
    if (field.name === 'picture') {
      profileSync.dropJoinPicture(origin);
    }
    return profileSync.withServer(origin, work);
  };
  const send = (run: () => Promise<RestResult<Member>>) => inLane(() => attempt(run));
  const sendValue = (run: () => Promise<RestResult<Member>>) =>
    inLane(async () => {
      // As the settings are when its turn comes, not as they were when it was asked for.
      const followed = !isCustom(settings.get().profile, origin, field.name);
      // Sent only once the field is the server's own, so the sync cannot replace it.
      if (followed && !(await field.change(true))) {
        fail();
        return false;
      }
      const sent = await attempt(run);
      if (!sent && followed) {
        await field.undo();
      }
      return sent;
    });
  return { send, sendValue, failure };
}

/** A request to the server, and why it failed, if it did. */
function useAttempt() {
  const { t } = useI18n();
  const [failure, setFailure] = useState<string>();
  const fail = () => setFailure(t('profile.failed'));
  const attempt = async (run: () => Promise<RestResult<Member>>) => {
    try {
      const result = await run();
      setFailure(result.ok ? undefined : failureMessage(t, result));
      return result.ok;
    } catch (error) {
      console.error('Could not change the profile on this server', error);
      fail();
      return false;
    }
  };
  return { attempt, failure, setFailure, fail };
}

/** Choosing a picture for this server alone, or removing the picture it has. */
function usePictureChange(connection: ServerConnection, field: Field) {
  const { pick, problem } = usePicturePick();
  const { send, sendValue, failure } = useServerChange(connection, field);
  const choose = async () => {
    const png = await pick();
    if (png) {
      await sendValue(() => setMyPicture(connection.rest, pngBlob(png)));
    }
  };
  const remove = () => send(() => removeMyPicture(connection.rest));
  return { choose, remove, problem, failure };
}

interface NicknameFormState {
  readonly connection: ServerConnection;
  readonly nickname: string;
  readonly field: Field;
}

/** The nickname being edited here, and sending it as joining would. */
function useNicknameChange({ connection, nickname, field }: NicknameFormState) {
  const { t } = useI18n();
  const [draft, setDraft] = useState(nickname);
  const [invalid, setInvalid] = useState<string>();
  const [saved, setSaved] = useState(false);
  const { sendValue, failure } = useServerChange(connection, field);
  const save = async (event: FormEvent) => {
    event.preventDefault();
    setSaved(false);
    const check = checkNickname(draft);
    setInvalid(check.ok ? undefined : nicknameMessage(t, check));
    if (!check.ok) {
      return;
    }
    // The default nickname typed here is the default, as when joining: it follows it.
    if (!field.paused && check.nickname === field.profile.nickname) {
      await field.change(false);
      setSaved(true);
      return;
    }
    setSaved(await sendValue(() => updateMe(connection.rest, { nickname: check.nickname })));
  };
  return { draft, setDraft, error: invalid ?? failure, saved, save };
}

function NicknameForm({ form: state, done }: { form: NicknameFormState; done(): void }) {
  const { t } = useI18n();
  const form = useNicknameChange(state);
  return (
    <form className="user-settings__field" onSubmit={(event) => void form.save(event)} noValidate>
      <TextField
        text={{
          label: t('profile.nicknameLabel'),
          hint: t('profile.nicknameHint'),
          error: form.error,
        }}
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
      <NicknameButtons saved={form.saved} field={state.field} done={done} />
    </form>
  );
}

/**
 * Saving; then following the default again, offered only when there is a default, or,
 * before anything was saved, not setting a nickname after all.
 */
function NicknameButtons({ saved, field, done }: { saved: boolean; field: Field; done(): void }) {
  const { t } = useI18n();
  const leave = () => {
    done();
    return field.custom ? field.change(false) : undefined;
  };
  return (
    <div className="button-row">
      <button type="submit" className="button button--primary button--small">
        {t('settings.profile.save')}
      </button>
      {!field.custom || field.profile.nickname ? (
        <QuietButton
          label={field.custom ? t('profile.useDefault') : t('admin.cancel')}
          onClick={leave}
          disabled={field.custom && field.paused}
        />
      ) : null}
      <p className="field-hint" role="status">
        {saved ? t('profile.saved') : ''}
      </p>
      {field.custom && field.paused && field.profile.nickname ? <PausedHint /> : null}
    </div>
  );
}
