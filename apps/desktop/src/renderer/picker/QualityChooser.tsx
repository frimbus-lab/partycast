// The right column of the share picker: the stream quality presets, each with what it
// costs to send, and a note that all of them send Full HD at 60 fps.

import { SHARE_QUALITIES, type ShareQuality } from '../../shared/capture';
import { useI18n } from '../i18n/context';
import { ChoiceCard } from './ChoiceCard';
import { Column } from './Column';
import { presetCost } from './choices';

export interface QualityChoice {
  readonly quality: ShareQuality;
  change(quality: ShareQuality): void;
}

export function QualityChooser({ choice }: { choice: QualityChoice }) {
  const { t } = useI18n();
  return (
    <Column text={{ title: t('voice.picker.quality'), hint: t('voice.picker.qualityHint') }}>
      {(titleId) => (
        <>
          <div className="picker__choices" role="radiogroup" aria-labelledby={titleId}>
            {SHARE_QUALITIES.map((quality) => (
              <Preset key={quality} quality={quality} choice={choice} />
            ))}
          </div>
          <p className="picker__note">{t('voice.picker.qualityNote')}</p>
        </>
      )}
    </Column>
  );
}

function Preset({ quality, choice }: { quality: ShareQuality; choice: QualityChoice }) {
  const { t } = useI18n();
  const cost = presetCost(quality);
  const option = {
    name: 'quality',
    title: t(`voice.picker.presets.${quality}.name`),
    hint: t(`voice.picker.presets.${quality}.hint`, cost),
    aside: t('voice.picker.mbps', { value: cost.mbps }),
  };
  const state = {
    checked: choice.quality === quality,
    disabled: false,
    pick: () => choice.change(quality),
  };
  return <ChoiceCard option={option} state={state} />;
}
