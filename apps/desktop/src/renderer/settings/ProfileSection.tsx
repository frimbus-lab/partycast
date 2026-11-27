// My Profile: the default nickname, which pre-fills joining a server, and the default
// picture, which servers get when they follow the default (ADR 0011).

import { type FormEvent, useState } from 'react';
import type { DesktopApi } from '../../shared/api';
import { checkNickname, MAX_NICKNAME_LENGTH } from '../../shared/nickname';
import { useServices } from '../app/services';
import { TextField } from '../app/TextField';
import { useI18n } from '../i18n/context';
import { nicknameMessage } from '../join/useJoin';
import { useDefaultPicture } from '../profile/useDefaultPicture';
import { usePicturePick } from '../profile/usePicturePick';
import { initials } from '../shell/initials';
import { useSettings } from '../store/hooks';
import { FieldError } from './FieldError';
import { useSettingChange } from './useSettingChange';

type Saved = 'idle' | 'saved';

/** The nickname being edited, and saving it as joining would send it. */
function useNicknameForm() {
  const { t } = useI18n();
  const { settings, failed, change } = useSettingChange();
  const [draft, setDraft] = useState(settings.profile.nickname);
  const [error, setError] = useState<string>();
  const [saved, setSaved] = useState<Saved>('idle');
  const save = (event: FormEvent) => {
    event.preventDefault();
    const check =
      draft.trim() === '' ? ({ ok: true, nickname: '' } as const) : checkNickname(draft);
    setError(check.ok ? undefined : nicknameMessage(t, check));
    setSaved('idle');
    if (check.ok) {
      void change((current) => ({
        profile: { ...current.profile, nickname: check.nickname },
      })).then((result) => {
        if (result) {
          setDraft(check.nickname);
          setSaved('saved');
        }
      });
    }
  };
  return { stored: settings.profile.nickname, draft, setDraft, error, saved, failed, save };
}

export function ProfileSection() {
  const { t } = useI18n();
  const form = useNicknameForm();
  return (
    <div className="profile-settings">
      <form className="user-settings__field" onSubmit={form.save} noValidate>
        <NicknameField form={form} />
        <div className="button-row profile-settings__save">
          <button type="submit" className="button button--primary button--small">
            {t('settings.profile.save')}
          </button>
          <SaveNote saved={form.saved} failed={form.failed} />
        </div>
      </form>
      <DefaultPicture nickname={form.stored} />
    </div>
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
function DefaultPicture({ nickname }: { nickname: string }) {
  const { t } = useI18n();
  const change = usePictureChange();
  const { pick, problem } = usePicturePick();
  const choose = () =>
    pick().then((png) => png && change.run((bridge) => bridge.profile.setPicture(png)));
  return (
    <figure className="profile-settings__picture">
      <PicturePreview picture={change.settings.profile.picture} nickname={nickname} />
      <figcaption>
        <strong className="field-label">{t('settings.profile.picture')}</strong>
        <span className="field-hint">{t('settings.profile.pictureHint')}</span>
      </figcaption>
      <div className="button-row">
        <button type="button" className="button button--small" onClick={choose}>
          {t('settings.profile.choosePicture')}
        </button>
        {change.settings.profile.picture ? (
          <button
            type="button"
            className="button button--small button--quiet"
            onClick={() => change.run((bridge) => bridge.profile.removePicture())}
          >
            {t('settings.profile.removePicture')}
          </button>
        ) : null}
      </div>
      {problem || change.failed ? (
        <FieldError text={t(`settings.profile.pictureProblem.${problem ?? 'failed'}`)} />
      ) : null}
    </figure>
  );
}

function PicturePreview({ picture, nickname }: { picture: string | null; nickname: string }) {
  const { t } = useI18n();
  const url = useDefaultPicture(picture);
  return url ? (
    <img className="profile-settings__initials" src={url} alt={t('settings.profile.picture')} />
  ) : (
    <span className="profile-settings__initials" aria-hidden="true">
      {initials(nickname)}
    </span>
  );
}

/** A change to the default picture through the bridge, and whether it failed. */
function usePictureChange() {
  const { bridge, settings: client } = useServices();
  const settings = useSettings(client);
  const [failed, setFailed] = useState(false);
  const run = (change: (bridge: DesktopApi) => Promise<unknown>) => {
    setFailed(false);
    return change(bridge).then(
      () => undefined,
      (error: unknown) => {
        console.error('Could not change the default picture', error);
        setFailed(true);
      },
    );
  };
  return { settings, run, failed };
}
