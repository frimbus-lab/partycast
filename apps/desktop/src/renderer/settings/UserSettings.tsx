// The User Settings (ADR 0011): a full-window page over the app (SettingsPage.tsx), opened
// from the gear or with Ctrl+, (Cmd+, on macOS). One's own profile comes first and the
// app's settings under their own label, with a search above them that goes to a setting
// (search/); Escape or the close button returns to where focus was.

import { useEffect, useId } from 'react';

import { type Overlay, SETTINGS_SECTIONS, type SettingsSection } from '../app/overlays';
import { useServices } from '../app/services';
import { useI18n } from '../i18n/context';
import { returnFocus } from '../ui/return-focus';
import { type SettingsFrame, SettingsPage } from './SettingsPage';
import { useGoToSetting } from './search/go-to-setting';
import { SettingsSearch } from './search/SettingsSearch';
import { SECTION_ICONS } from './section-icons';
import { SectionBody } from './sections';

/** The first of the app's own settings, which their label goes above. */
const FIRST_APP_SECTION: SettingsSection = 'appearance';

type SettingsOverlay = Extract<Overlay, { kind: 'settings' }>;

export function UserSettings({ overlay, mac }: { overlay: SettingsOverlay; mac: boolean }) {
  const { t } = useI18n();
  const { overlays } = useServices();
  const ids = useId();
  const { section } = overlay;
  const close = () => overlays.close();
  useSettingsFocus(`${ids}-${section}`, close);
  const note = useGoToSetting(overlay.setting, {
    panel: () => document.getElementById(`${ids}-panel`),
    tab: () => document.getElementById(`${ids}-${section}`),
  });
  return (
    <div
      className="settings-page user-settings"
      role="dialog"
      aria-modal="true"
      aria-labelledby={`${ids}-title`}
    >
      <SettingsPage frame={useFrame(ids, section, close)}>
        {note ? <p className="settings-search__note">{t(note)}</p> : null}
        <p className="visually-hidden" role="status">
          {note ? t(note) : null}
        </p>
        <SectionBody section={section} mac={mac} />
      </SettingsPage>
    </div>
  );
}

/** The sections as tabs, the search above them, and choosing one. */
function useFrame(ids: string, section: SettingsSection, close: () => void) {
  const { t } = useI18n();
  const { overlays } = useServices();
  const frame: SettingsFrame<SettingsSection> = {
    ids,
    title: t('settings.title'),
    sections: SETTINGS_SECTIONS,
    selected: section,
    look: (shown) => ({
      label: t(`settings.sections.${shown}`),
      icon: SECTION_ICONS[shown],
      ...(shown === FIRST_APP_SECTION ? { group: t('settings.appGroup') } : {}),
    }),
    select: (next) => overlays.open({ kind: 'settings', section: next }),
    close,
    search: <SettingsSearch />,
  };
  return frame;
}

/**
 * Focuses the first tab when the settings open and returns focus where it was when they
 * close. Escape closes them, unless something inside handled it first.
 */
function useSettingsFocus(firstTab: string, close: () => void) {
  // biome-ignore lint/correctness/useExhaustiveDependencies: only the tab shown on opening.
  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    document.getElementById(firstTab)?.focus();
    // The rest of the app stops being inert only once React has committed.
    return () => queueMicrotask(() => previous?.isConnected && returnFocus(previous));
  }, []);
  useEffect(() => {
    const keyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) {
        event.preventDefault();
        close();
      }
    };
    document.addEventListener('keydown', keyDown);
    return () => document.removeEventListener('keydown', keyDown);
  }, [close]);
}
