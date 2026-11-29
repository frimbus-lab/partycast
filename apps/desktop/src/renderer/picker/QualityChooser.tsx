// The right column of the share picker: the stream quality presets, each with what it
// costs to send, and a note that all of them send Full HD at 60 fps.

import { useId } from 'react';

import { SHARE_QUALITIES, type ShareQuality } from '../../shared/capture';
import { useI18n } from '../i18n/context';
import { ChoiceCard } from './ChoiceCard';
import { presetCost } from './choices';

export function QualityChooser(props: {
  quality: ShareQuality;
  change: (q: ShareQuality) => void;
}) {
  const { t } = useI18n();
  const titleId = useId();
  return (
    <section className="picker__column" aria-labelledby={titleId}>
      <h2 id={titleId} className="picker__heading">
        {t('voice.picker.quality')}
      </h2>
      <p className="picker__hint">{t('voice.picker.qualityHint')}</p>
      <div className="picker__choices" role="radiogroup" aria-labelledby={titleId}>
        {SHARE_QUALITIES.map((quality) => {
          const cost = presetCost(quality);
          return (
            <ChoiceCard
              key={quality}
              option={{ name: 'quality', title: t(`voice.picker.presets.${quality}.name`) }}
              hint={t(`voice.picker.presets.${quality}.hint`, cost)}
              state={{
                checked: props.quality === quality,
                disabled: false,
                aside: t('voice.picker.mbps', { value: cost.mbps }),
              }}
              pick={() => props.change(quality)}
            />
          );
        })}
      </div>
      <p className="picker__note">{t('voice.picker.qualityNote')}</p>
    </section>
  );
}
