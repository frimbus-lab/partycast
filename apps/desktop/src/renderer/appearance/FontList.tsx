// Fonts the person added from files on this computer: added through a native dialog,
// checked by the main process, chosen in the tweaks, and removable here.

import { useState } from 'react';

import type { CustomFont, FontImport } from '../../shared/fonts';
import { useServices } from '../app/services';
import { useI18n } from '../i18n/context';
import { FieldError } from '../settings/FieldError';

export function FontList({ fonts }: { fonts: readonly CustomFont[] }) {
  const { t } = useI18n();
  const { bridge } = useServices();
  const [outcome, setOutcome] = useState<FontImport>();
  const add = () =>
    bridge.fonts.import().then(setOutcome, (error: unknown) => {
      console.error('Could not add the font', error);
      setOutcome({ ok: false, problem: 'unreadable' });
    });
  return (
    <section className="user-settings__group" aria-labelledby="fonts-title" data-setting="fonts">
      <h2 id="fonts-title" className="user-settings__subheading">
        {t('settings.appearance.fonts')}
      </h2>
      <p className="field-hint">{t('settings.appearance.fontsHint')}</p>
      <FontEntries fonts={fonts} />
      <button type="button" className="button button--small" onClick={add}>
        {t('settings.appearance.addFont')}
      </button>
      {outcome && !outcome.ok && outcome.problem !== 'cancelled' ? (
        <FieldError text={t(`settings.appearance.fontProblem.${outcome.problem}`)} />
      ) : null}
    </section>
  );
}

function FontEntries({ fonts }: { fonts: readonly CustomFont[] }) {
  const { t } = useI18n();
  const { bridge } = useServices();
  const remove = (font: CustomFont) =>
    bridge.fonts
      .remove(font.id)
      .catch((error: unknown) => console.error('Could not remove the font', error));
  if (fonts.length === 0) {
    return <p className="note">{t('settings.appearance.noFonts')}</p>;
  }
  return (
    <ul className="font-list">
      {fonts.map((font) => (
        <li key={font.id} className="font-list__font">
          <span>{font.family}</span>
          <button
            type="button"
            className="button button--small button--quiet"
            onClick={() => remove(font)}
          >
            {t('settings.appearance.removeFont', { family: font.family })}
          </button>
        </li>
      ))}
    </ul>
  );
}
