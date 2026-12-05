// Settings > Appearance (ADR 0011): the theme, or a dark and a light one to follow the
// system with, tweaks over it, theme files and custom fonts. Changes apply at once.

import type { AppearanceSettings } from '../../shared/settings';
import { defaultThemeId } from '../../shared/themes/appearance';
import type { Scheme, Theme, ThemeSummary } from '../../shared/themes/theme';
import { useServices } from '../app/services';
import { useI18n } from '../i18n/context';
import { FieldError } from '../settings/FieldError';
import { Switch } from '../ui/controls';
import { exportedTheme } from './exported-theme';
import { FontList } from './FontList';
import { ThemeFiles } from './ThemeFiles';
import { ThemePicker } from './ThemePicker';
import { Tweaks } from './Tweaks';
import { useChosenTheme } from './useAppearance';
import { useAppearanceChange } from './useAppearanceChange';

export function AppearanceSection() {
  const { t } = useI18n();
  const { appearance: client } = useServices();
  const { appearance, failed, change } = useAppearanceChange();
  const { theme, library } = useChosenTheme(client, appearance);
  const remove = useRemoveTheme(change);
  return (
    <>
      <label
        className="appearance-follow"
        htmlFor="settings-follow-system"
        data-setting="followSystem"
      >
        <Switch
          id="settings-follow-system"
          checked={appearance.followSystem}
          onChange={({ target }) => change({ followSystem: target.checked })}
        />
        {t('settings.appearance.followSystem')}
      </label>
      <Pickers themes={library.themes} appearance={appearance} change={change} remove={remove} />
      {failed ? <FieldError text={t('settings.appearance.failed')} /> : null}
      <Tweaks theme={theme} appearance={appearance} fonts={library.fonts} change={change} />
      <ThemeFiles theme={exportedTheme(theme, appearance, library.fonts)} />
      <FontList fonts={library.fonts} />
    </>
  );
}

/** The theme settings that name a removed theme, moved to the default theme of its scheme. */
export function replacingRemoved(
  appearance: AppearanceSettings,
  removed: Theme,
): Partial<AppearanceSettings> {
  const fallback = defaultThemeId(removed.scheme);
  const keys = ['theme', 'darkTheme', 'lightTheme'] as const;
  return Object.fromEntries(
    keys.filter((key) => appearance[key] === removed.id).map((key) => [key, fallback]),
  );
}

/** Removes an imported theme; if it was in use, the default theme of its scheme takes over. */
function useRemoveTheme(change: (patch: Partial<AppearanceSettings>) => unknown) {
  const { bridge, settings } = useServices();
  return (removed: Theme) => {
    bridge.themes.remove(removed.id).then(
      () => change(replacingRemoved(settings.get().appearance, removed)),
      (error: unknown) => console.error('Could not remove the theme', error),
    );
  };
}

interface PickersProps {
  readonly themes: readonly ThemeSummary[];
  readonly appearance: AppearanceSettings;
  change(patch: Partial<AppearanceSettings>): void;
  remove(theme: Theme): void;
}

/** One picker of every theme, or, following the system, one per scheme. */
function Pickers({ themes, appearance, change, remove }: PickersProps) {
  const { t } = useI18n();
  if (!appearance.followSystem) {
    return (
      <ThemePicker
        group={{ legend: t('settings.appearance.theme'), name: 'theme' }}
        themes={themes}
        chosen={appearance.theme}
        on={{ choose: (theme) => change({ theme: theme.id }), remove }}
      />
    );
  }
  const picker = (scheme: Scheme, key: 'darkTheme' | 'lightTheme') => (
    <ThemePicker
      group={{ legend: t(`settings.appearance.${key}`), name: key }}
      themes={themes.filter((entry) => entry.theme.scheme === scheme)}
      chosen={appearance[key]}
      on={{ choose: (theme) => change({ [key]: theme.id }), remove }}
    />
  );
  return (
    <>
      {picker('dark', 'darkTheme')}
      {picker('light', 'lightTheme')}
    </>
  );
}
