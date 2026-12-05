// My Profile: the default nickname and the default picture, which every server shows
// unless set otherwise for it (ADR 0016). A default field that was lost is sent to no
// server until the person keeps it as it is or changes it here.

import { type FormEvent, useState } from 'react';
import { checkNickname, MAX_NICKNAME_LENGTH } from '../../shared/nickname';
import type { ProfileField, ProfileSettings } from '../../shared/settings';
import { useServices } from '../app/services';
import { TextField } from '../app/TextField';
import { useI18n } from '../i18n/context';
import type { Translate } from '../i18n/types';
import { nicknameMessage } from '../join/useJoin';
import { PictureOrInitials } from '../profile/PictureOrInitials';
import { PictureProblem } from '../profile/PictureProblem';
import { useDefaultPicture } from '../profile/useDefaultPicture';
import { usePicturePick } from '../profile/usePicturePick';
import { useSettings } from '../store/hooks';
import { FieldError } from './FieldError';

type Saved = 'idle' | 'saved';

/**
 * The nickname being edited, and saving it as joining would. The main process sets it,
 * which also confirms it if it was lost (ADR 0016).
 */
function useNicknameForm() {
  const { t } = useI18n();
  const { bridge, settings: client } = useServices();
  const settings = useSettings(client);
  const [draft, setDraft] = useState(settings.profile.nickname);
  const [error, setError] = useState<string>();
  const [saved, setSaved] = useState<Saved>('idle');
  const [failed, setFailed] = useState(false);
  const save = (event: FormEvent) => {
    event.preventDefault();
    const check =
      draft.trim() === '' ? ({ ok: true, nickname: '' } as const) : checkNickname(draft);
    setError(check.ok ? undefined : nicknameMessage(t, check));
    setSaved('idle');
    if (check.ok) {
      bridge.profile.setNickname(check.nickname).then(
        () => {
          setFailed(false);
          setDraft(check.nickname);
          setSaved('saved');
        },
        (cause: unknown) => {
          console.error('Could not save the default nickname', cause);
          setFailed(true);
        },
      );
    }
  };
  return { stored: settings.profile.nickname, draft, setDraft, error, saved, failed, save };
}

export function ProfileSection() {
  const { t } = useI18n();
  const form = useNicknameForm();
  const picture = useDefaultPictureChange();
  return (
    <div className="profile-settings">
      <UnconfirmedNotice choosePicture={picture.choose} />
      <form
        className="user-settings__field"
        data-setting="nickname"
        onSubmit={form.save}
        noValidate
      >
        <NicknameField form={form} />
        <div className="button-row profile-settings__save">
          <button type="submit" className="button button--primary button--small">
            {t('settings.profile.save')}
          </button>
          <SaveNote saved={form.saved} failed={form.failed} />
        </div>
      </form>
      <DefaultPicture nickname={form.stored} change={picture} />
    </div>
  );
}

/** The default fields that were lost: keeping them as they are, or changing them. */
function UnconfirmedNotice({ choosePicture }: { choosePicture(): void }) {
  const { t } = useI18n();
  const { profile } = useSettings(useServices().settings);
  const { unconfirmed } = profile;
  const keep = useKeep(unconfirmed);
  if (unconfirmed.length === 0) {
    return null;
  }
  const named = unconfirmed.length > 1 ? 'both' : (unconfirmed[0] as ProfileField);
  return (
    <section className="note note--warning profile-settings__unconfirmed" role="status">
      <p>{t(`settings.profile.unconfirmed.${named}`)}</p>
      {unconfirmed.map((field) => (
        <p key={field}>{keptAs(t, profile, field)}</p>
      ))}
      <div className="button-row">
        <button type="button" className="button button--primary button--small" onClick={keep.run}>
          {t(
            named === 'both'
              ? 'settings.profile.unconfirmed.keepBoth'
              : 'settings.profile.unconfirmed.keepOne',
          )}
        </button>
        <EditButtons fields={unconfirmed} choosePicture={choosePicture} />
      </div>
      {keep.failed ? <FieldError text={t('settings.profile.unconfirmed.failed')} /> : null}
    </section>
  );
}

/**
 * What keeping a lost field means: the values standing in for it are usually empty, and
 * keeping none removes the picture from the servers that follow the default.
 */
function keptAs(t: Translate, profile: ProfileSettings, field: ProfileField): string {
  if (field === 'nickname') {
    return profile.nickname
      ? t('settings.profile.unconfirmed.hasNickname', { nickname: profile.nickname })
      : t('settings.profile.unconfirmed.noNickname');
  }
  return t(
    profile.picture
      ? 'settings.profile.unconfirmed.hasPicture'
      : 'settings.profile.unconfirmed.noPicture',
  );
}

/** Changing each lost field instead of keeping it. */
function EditButtons(props: { fields: readonly ProfileField[]; choosePicture(): void }) {
  const { t } = useI18n();
  return (
    <>
      {props.fields.includes('nickname') ? (
        <QuietButton
          label={t('settings.profile.unconfirmed.editNickname')}
          onClick={focusNickname}
        />
      ) : null}
      {props.fields.includes('picture') ? (
        <QuietButton label={t('settings.profile.choosePicture')} onClick={props.choosePicture} />
      ) : null}
    </>
  );
}

const focusNickname = () => document.getElementById('settings-nickname')?.focus();

/** Keeping the lost default fields as they are, through the main process. */
function useKeep(fields: readonly ProfileField[]) {
  const { bridge } = useServices();
  const [failed, setFailed] = useState(false);
  const run = () => {
    setFailed(false);
    bridge.profile.confirm(fields).catch((error: unknown) => {
      console.error('Could not keep the default profile', error);
      setFailed(true);
    });
  };
  return { run, failed };
}

function QuietButton({ label, onClick }: { label: string; onClick(): void }) {
  return (
    <button type="button" className="button button--small button--quiet" onClick={onClick}>
      {label}
    </button>
  );
}

function NicknameField({ form }: { form: ReturnType<typeof useNicknameForm> }) {
  const { t } = useI18n();
  return (
    <TextField
      text={{
        label: t('settings.profile.nickname'),
        hint: t('settings.profile.nicknameHint'),
        error: form.error,
      }}
      input={{
        id: 'settings-nickname',
        className: 'text-input',
        value: form.draft,
        onChange: (event) => form.setDraft(event.target.value),
        maxLength: MAX_NICKNAME_LENGTH * 4,
        autoComplete: 'nickname',
        spellCheck: false,
      }}
    />
  );
}

function SaveNote({ saved, failed }: { saved: Saved; failed: boolean }) {
  const { t } = useI18n();
  if (failed) {
    return <FieldError text={t('settings.profile.saveFailed')} />;
  }
  return (
    <p className="field-hint" role="status">
      {saved === 'saved' ? t('settings.profile.saved') : ''}
    </p>
  );
}

/** The default picture: its preview, or the initials people see without one. */
function DefaultPicture({
  nickname,
  change,
}: {
  nickname: string;
  change: ReturnType<typeof useDefaultPictureChange>;
}) {
  const { t } = useI18n();
  return (
    <figure className="profile-settings__picture" data-setting="picture">
      <PicturePreview picture={change.picture} nickname={nickname} />
      <figcaption>
        <strong className="field-label">{t('settings.profile.picture')}</strong>
        <span className="field-hint">{t('settings.profile.pictureHint')}</span>
      </figcaption>
      <div className="button-row">
        <button type="button" className="button button--small" onClick={change.choose}>
          {t('settings.profile.choosePicture')}
        </button>
        {change.picture ? (
          <QuietButton label={t('settings.profile.removePicture')} onClick={change.remove} />
        ) : null}
      </div>
      <PictureProblem problem={change.problem} />
    </figure>
  );
}

function PicturePreview({ picture, nickname }: { picture: string | null; nickname: string }) {
  const { t } = useI18n();
  return (
    <PictureOrInitials
      url={useDefaultPicture(picture)}
      nickname={nickname}
      className="profile-settings__initials"
      alt={t('settings.profile.picture')}
    />
  );
}

/** Choosing or removing the default picture through the bridge, and what went wrong. */
function useDefaultPictureChange() {
  const { bridge, settings: client } = useServices();
  const { picture } = useSettings(client).profile;
  const { pick, problem } = usePicturePick();
  const [failed, setFailed] = useState(false);
  const run = (change: () => Promise<unknown>) => {
    setFailed(false);
    return change().then(
      () => undefined,
      (error: unknown) => {
        console.error('Could not change the default picture', error);
        setFailed(true);
      },
    );
  };
  const choose = () => {
    void pick().then((png) => png && run(() => bridge.profile.setPicture(png)));
  };
  const remove = () => void run(() => bridge.profile.removePicture());
  return { picture, choose, remove, problem: problem ?? (failed ? 'failed' : undefined) };
}
