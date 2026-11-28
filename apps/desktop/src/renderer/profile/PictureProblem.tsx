// Why a picture file was not used, where it was chosen.

import { useI18n } from '../i18n/context';
import { FieldError } from '../settings/FieldError';
import type { PickProblem } from './usePicturePick';

export function PictureProblem({ problem }: { problem: PickProblem | undefined }) {
  const { t } = useI18n();
  return problem ? <FieldError text={t(`settings.profile.pictureProblem.${problem}`)} /> : null;
}
