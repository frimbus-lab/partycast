// Tweaks over any theme: the accent colour, the UI and code fonts, text size, density
// and motion. Each is a plain control; the main process validates every value.

import { type ReactNode, useEffect, useId, useRef, useState } from 'react';

import type { CustomFont } from '../../shared/fonts';
import { type AppearanceSettings, type FontChoice, TEXT_SIZES } from '../../shared/settings';
import type { Theme } from '../../shared/themes/theme';
import { useI18n } from '../i18n/context';
import type { SettingId } from '../settings/search/catalog';
import { Select, Slider } from '../ui/controls';

export interface TweaksProps {
  readonly theme: Theme;
  readonly appearance: AppearanceSettings;
  readonly fonts: readonly CustomFont[];
  change(patch: Partial<AppearanceSettings>): void;
}

export function Tweaks(props: TweaksProps) {
  const { t } = useI18n();
  return (
    <section className="user-settings__group appearance-tweaks" aria-labelledby="tweaks-title">
      <h2 id="tweaks-title" className="user-settings__subheading">
        {t('settings.appearance.tweaks')}
      </h2>
      <AccentControl {...props} />
      <FontControl kind="uiFont" {...props} />
      <FontControl kind="codeFont" {...props} />
      <TextSizeControl {...props} />
      <DensityControl {...props} />
      <MotionControl {...props} />
    </section>
  );
}

interface FieldProps {
  readonly label: string;
  /** The setting's id in the search's catalog. */
  readonly setting: SettingId;
  children(id: string): ReactNode;
}

/** A labelled control; `children` renders the control with the id its label points to. */
function Field({ label, setting, children }: FieldProps) {
  const id = useId();
  return (
    <div className="appearance-tweaks__field" data-setting={setting}>
      <label className="field-label" htmlFor={id}>
        {label}
      </label>
      {children(id)}
    </div>
  );
}

/** How long the accent rests before it is stored, so dragging the picker writes once. */
export const ACCENT_SETTLE_MS = 300;

/**
 * The accent as it is being picked: shown at once, stored once it settles or the field
 * loses focus, so dragging across the colour picker does not write the settings on
 * every step.
 */
function useAccentDraft(change: TweaksProps['change']) {
  const [draft, setDraft] = useState<string>();
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const commit = (value: string | undefined) => {
    clearTimeout(timer.current);
    if (value !== undefined) {
      change({ accent: value });
    }
    setDraft(undefined);
  };
  useEffect(() => () => clearTimeout(timer.current), []);
  const pick = (value: string) => {
    setDraft(value);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => commit(value), ACCENT_SETTLE_MS);
  };
  return { draft, pick, commit: () => commit(draft) };
}

function AccentControl({ theme, appearance, change }: TweaksProps) {
  const { t } = useI18n();
  const accent = useAccentDraft(change);
  return (
    <Field label={t('settings.appearance.accent')} setting="accent">
      {(id) => (
        <span className="appearance-tweaks__row">
          <input
            id={id}
            type="color"
            className="appearance-tweaks__color"
            value={accent.draft ?? appearance.accent ?? theme.colors.accent.fill}
            onChange={({ target }) => accent.pick(target.value.toLowerCase())}
            onBlur={accent.commit}
          />
          {appearance.accent ? (
            <button
              type="button"
              className="button button--small"
              onClick={() => change({ accent: null })}
            >
              {t('settings.appearance.accentReset')}
            </button>
          ) : null}
        </span>
      )}
    </Field>
  );
}

function FontControl({
  kind,
  theme,
  appearance,
  fonts,
  change,
}: TweaksProps & { kind: 'uiFont' | 'codeFont' }) {
  const { t } = useI18n();
  // "Figtree Variable" is the variable build of Figtree; people know it as Figtree.
  const family = (theme.fonts[kind === 'uiFont' ? 'ui' : 'code'][0] ?? '').replace(
    / Variable$/,
    '',
  );
  return (
    <Field label={t(`settings.appearance.${kind}`)} setting={kind}>
      {(id) => (
        <Select
          id={id}
          value={appearance[kind]}
          onChange={({ target }) => change({ [kind]: target.value as FontChoice })}
        >
          <option value="theme">{t('settings.appearance.fontTheme', { family })}</option>
          <option value="system">{t('settings.appearance.fontSystem')}</option>
          <FontOptions fonts={fonts} />
        </Select>
      )}
    </Field>
  );
}

function TextSizeControl({ appearance, change }: TweaksProps) {
  const { t } = useI18n();
  const first = Math.min(...TEXT_SIZES);
  const last = Math.max(...TEXT_SIZES);
  return (
    <Field label={t('settings.appearance.textSize')} setting="textSize">
      {(id) => (
        <span className="appearance-tweaks__row">
          <Slider
            id={id}
            min={first}
            max={last}
            step={5}
            value={appearance.textSize}
            onChange={({ target }) => change({ textSize: Number(target.value) })}
          />
          <output htmlFor={id}>
            {t('settings.appearance.percent', { value: appearance.textSize })}
          </output>
        </span>
      )}
    </Field>
  );
}

function DensityControl({ theme, appearance, change }: TweaksProps) {
  const { t } = useI18n();
  return (
    <Field label={t('settings.appearance.density')} setting="density">
      {(id) => (
        <Select
          id={id}
          value={appearance.density}
          onChange={({ target }) =>
            change({ density: target.value as AppearanceSettings['density'] })
          }
        >
          <option value="theme">
            {t('settings.appearance.densityTheme', {
              density: t(`settings.appearance.${theme.density}`),
            })}
          </option>
          <option value="cozy">{t('settings.appearance.cozy')}</option>
          <option value="compact">{t('settings.appearance.compact')}</option>
        </Select>
      )}
    </Field>
  );
}

function MotionControl({ appearance, change }: TweaksProps) {
  const { t } = useI18n();
  return (
    <Field label={t('settings.appearance.motion')} setting="motion">
      {(id) => (
        <Select
          id={id}
          value={appearance.reduceMotion}
          onChange={({ target }) =>
            change({ reduceMotion: target.value === 'always' ? 'always' : 'system' })
          }
        >
          <option value="system">{t('settings.appearance.motionSystem')}</option>
          <option value="always">{t('settings.appearance.motionAlways')}</option>
        </Select>
      )}
    </Field>
  );
}

function FontOptions({ fonts }: { fonts: readonly CustomFont[] }) {
  return fonts.map((font) => (
    <option key={font.id} value={`custom:${font.id}`}>
      {font.family}
    </option>
  ));
}
