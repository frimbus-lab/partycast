// The picture for a server being joined: the one chosen, checked and cropped as in My
// Profile, or else the default picture, or the initials the group sees without one, as
// they do while the default picture is paused (ADR 0016).

import { isConfirmed, type ProfileSettings } from '../../shared/settings';
import { useServices } from '../app/services';
import { useI18n } from '../i18n/context';
import { PictureOrInitials } from '../profile/PictureOrInitials';
import { PictureProblem } from '../profile/PictureProblem';
import { useDefaultPicture } from '../profile/useDefaultPicture';
import { usePicturePick } from '../profile/usePicturePick';
import { usePngUrl } from '../profile/usePngUrl';
import { useSettings } from '../store/hooks';

interface JoinPictureProps {
  /** The picture chosen, if any, and choosing another or none. */
  readonly choice: {
    readonly picture: Uint8Array | undefined;
    onChange(picture: Uint8Array | undefined): void;
  };
  /** The nickname whose initials stand in when there is no picture. */
  readonly nickname: string;
  readonly disabled: boolean;
}

export function JoinPicture({ choice, nickname, disabled }: JoinPictureProps) {
  const { picture, onChange } = choice;
  const { t } = useI18n();
  const { profile } = useSettings(useServices().settings);
  const { pick, problem } = usePicturePick();
  const choose = () => pick().then((png) => png && onChange(png));
  const hint = t(pictureHint(profile));
  return (
    <fieldset className="join-picture" disabled={disabled}>
      <legend className="field-label">{t('join.pictureLabel')}</legend>
      <PicturePreview picture={picture} nickname={nickname || profile.nickname} />
      <div className="button-row">
        <button type="button" className="button button--small" onClick={() => void choose()}>
          {t('join.choosePicture')}
        </button>
        {picture ? (
          <button
            type="button"
            className="button button--small button--quiet"
            onClick={() => onChange(undefined)}
          >
            {t('join.useDefaultPicture')}
          </button>
        ) : null}
      </div>
      <p className="field-hint">{hint}</p>
      <PictureProblem problem={problem} />
    </fieldset>
  );
}

function pictureHint(profile: ProfileSettings) {
  if (!isConfirmed(profile, 'picture')) {
    return 'join.picturePausedHint';
  }
  return profile.picture ? 'join.pictureDefaultHint' : 'join.pictureHint';
}

/** The picture chosen, or else the default one, unless it is paused. */
function PicturePreview({
  picture,
  nickname,
}: {
  picture: Uint8Array | undefined;
  nickname: string;
}) {
  const { profile } = useSettings(useServices().settings);
  const chosen = usePngUrl(picture);
  const fallback = useDefaultPicture(isConfirmed(profile, 'picture') ? profile.picture : null);
  const url = picture ? chosen : fallback;
  return <PictureOrInitials url={url} nickname={nickname} className="join-picture__preview" />;
}
