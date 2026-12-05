// A theme picker: themes as radio cards, each with a live preview drawn in its own
// colours; imported themes can be removed from here.

import type { CSSProperties } from 'react';

import type { Theme, ThemeSummary } from '../../shared/themes/theme';
import { useI18n } from '../i18n/context';

export interface PickerProps {
  /** The group's legend, and its radio group's name: unique on the page, its setting's id. */
  readonly group: { readonly legend: string; readonly name: string };
  readonly themes: readonly ThemeSummary[];
  readonly chosen: string;
  readonly on: { choose(theme: Theme): void; remove(theme: Theme): void };
}

export function ThemePicker({ group, themes, chosen, on }: PickerProps) {
  const { legend, name } = group;
  return (
    <fieldset className="user-settings__fieldset" data-setting={name}>
      <legend className="user-settings__subheading">{legend}</legend>
      <ul className="theme-cards">
        {themes.map(({ theme, builtIn }) => (
          <li key={theme.id} className="theme-card">
            <label className="theme-card__choice">
              <input
                type="radio"
                name={name}
                checked={chosen === theme.id}
                onChange={() => on.choose(theme)}
              />
              <ThemePreview theme={theme} />
              <span className="theme-card__name">{theme.name}</span>
            </label>
            {builtIn ? null : <RemoveTheme theme={theme} remove={on.remove} />}
          </li>
        ))}
      </ul>
    </fieldset>
  );
}

function RemoveTheme({ theme, remove }: { theme: Theme; remove: (theme: Theme) => void }) {
  const { t } = useI18n();
  return (
    <button
      type="button"
      className="button button--small button--quiet theme-card__remove"
      onClick={() => remove(theme)}
    >
      {t('settings.appearance.remove', { name: theme.name })}
    </button>
  );
}

/** A small app in the theme's colours: rail, sidebar, a message and the accent. */
function ThemePreview({ theme }: { theme: Theme }) {
  const { background, text, accent } = theme.colors;
  const style = {
    '--preview-app': background.app,
    '--preview-sidebar': background.sidebar,
    '--preview-main': background.main,
    '--preview-text': text.normal,
    '--preview-muted': text.muted,
    '--preview-accent': accent.fill,
  } as CSSProperties;
  return (
    <span className="theme-preview" style={style} aria-hidden="true">
      <span className="theme-preview__rail" />
      <span className="theme-preview__sidebar" />
      <span className="theme-preview__main">
        <span className="theme-preview__line" />
        <span className="theme-preview__line theme-preview__line--muted" />
        <span className="theme-preview__accent" />
      </span>
    </span>
  );
}
