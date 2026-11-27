// My Profile: the default nickname, which pre-fills joining a server (ADR 0011), and the
// place where the profile picture will go. Pictures come later, so that place says so
// and shows the initials people see until then.

import { type FormEvent, useState } from 'react';

import { checkNickname, MAX_NICKNAME_LENGTH } from '../../shared/nickname';
import { TextField } from '../app/TextField';
import { useI18n } from '../i18n/context';
import { nicknameMessage } from '../join/useJoin';
import { initials } from '../shell/initials';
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
      void change({ profile: { nickname: check.nickname } }).then((result) => {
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
      <PicturePlaceholder nickname={form.stored} />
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

/** Where the picture will be chosen; for now, the initials people see instead. */
function PicturePlaceholder({ nickname }: { nickname: string }) {
  const { t } = useI18n();
  return (
    <figure className="profile-settings__picture">
      <span className="profile-settings__initials" aria-hidden="true">
        {initials(nickname)}
      </span>
      <figcaption>
        <strong className="field-label">{t('settings.profile.picture')}</strong>
        <span className="field-hint">{t('settings.profile.pictureLater')}</span>
      </figcaption>
    </figure>
  );
}
