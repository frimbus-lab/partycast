// The User Settings (ADR 0011): a full-window view over the app, opened from the gear or
// with Ctrl+, (Cmd+, on macOS). Its sections are tabs down the side (WAI-ARIA tabs
// pattern: the arrows, Home and End move between them and show each), one's own profile
// first and the app's settings under their own label; Escape or the close button returns
// to where focus was.

import { Fragment, type KeyboardEvent, useEffect, useId } from 'react';

import { SETTINGS_SECTIONS, type SettingsSection } from '../app/overlays';
import { useServices } from '../app/services';
import { useI18n } from '../i18n/context';
import { Icon } from '../ui/Icon';
import { CloseIcon } from '../ui/icons';
import { rovingIndex } from '../ui/roving';
import { SECTION_ICONS } from './section-icons';
import { SectionBody } from './sections';

export function UserSettings({ section, mac }: { section: SettingsSection; mac: boolean }) {
  const { t } = useI18n();
  const { overlays } = useServices();
  const ids = useId();
  const close = () => overlays.close();
  useSettingsFocus(`${ids}-${section}`, close);
  return (
    <div className="user-settings" role="dialog" aria-modal="true" aria-labelledby={`${ids}-title`}>
      <nav className="user-settings__nav">
        <h2 id={`${ids}-title`} className="section-title">
          {t('settings.title')}
        </h2>
        <SectionTabs
          ids={ids}
          selected={section}
          select={(next) => overlays.open({ kind: 'settings', section: next })}
        />
      </nav>
      <div className="user-settings__content">
        <SectionPanel ids={ids} section={section} mac={mac} />
        <CloseButton close={close} />
      </div>
    </div>
  );
}

function SectionPanel({
  ids,
  section,
  mac,
}: {
  ids: string;
  section: SettingsSection;
  mac: boolean;
}) {
  const { t } = useI18n();
  return (
    <section
      id={`${ids}-panel`}
      role="tabpanel"
      aria-labelledby={`${ids}-${section}`}
      className="user-settings__panel"
    >
      <h1 className="user-settings__heading">{t(`settings.sections.${section}`)}</h1>
      <SectionBody section={section} mac={mac} />
    </section>
  );
}

/** A ring with Esc under it, as people know it from other apps. */
function CloseButton({ close }: { close: () => void }) {
  const { t } = useI18n();
  return (
    <button type="button" className="user-settings__close" onClick={close}>
      <span className="user-settings__close-ring">
        <CloseIcon />
      </span>
      <span aria-hidden="true">{t('settings.escape')}</span>
      <span className="visually-hidden">{t('settings.close')}</span>
    </button>
  );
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
    return () => queueMicrotask(() => previous?.isConnected && previous.focus());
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

interface SectionTabsProps {
  readonly ids: string;
  readonly selected: SettingsSection;
  select(section: SettingsSection): void;
}

/** Shows and focuses the section an arrow, Home or End moves to. */
function tabKeys({ ids, selected, select }: SectionTabsProps) {
  return (event: KeyboardEvent<HTMLDivElement>) => {
    const current = SETTINGS_SECTIONS.indexOf(selected);
    const options = { orientation: 'vertical', wrap: true } as const;
    const next = rovingIndex(event.key, current, SETTINGS_SECTIONS.length, options);
    const section = next === undefined ? undefined : SETTINGS_SECTIONS[next];
    if (section) {
      event.preventDefault();
      select(section);
      document.getElementById(`${ids}-${section}`)?.focus();
    }
  };
}

/** The first of the app's own settings, which their label goes above. */
const FIRST_APP_SECTION: SettingsSection = 'appearance';

function SectionTabs(props: SectionTabsProps) {
  const { t } = useI18n();
  const { ids, selected, select } = props;
  return (
    <div
      role="tablist"
      aria-orientation="vertical"
      aria-labelledby={`${ids}-title`}
      className="user-settings__tabs"
      onKeyDown={tabKeys(props)}
    >
      {SETTINGS_SECTIONS.map((section) => (
        <Fragment key={section}>
          {section === FIRST_APP_SECTION ? (
            // A visual label: the tabs' own names say what each is to a screen reader.
            <span className="section-title user-settings__group-label" aria-hidden="true">
              {t('settings.appGroup')}
            </span>
          ) : null}
          <SectionTab tab={{ ids, section, selected: section === selected }} select={select} />
        </Fragment>
      ))}
    </div>
  );
}

interface SectionTabProps {
  readonly tab: {
    readonly ids: string;
    readonly section: SettingsSection;
    readonly selected: boolean;
  };
  select(section: SettingsSection): void;
}

function SectionTab({ tab: { ids, section, selected }, select }: SectionTabProps) {
  const { t } = useI18n();
  return (
    <button
      id={`${ids}-${section}`}
      type="button"
      role="tab"
      className="user-settings__tab"
      aria-selected={selected}
      aria-controls={selected ? `${ids}-panel` : undefined}
      tabIndex={selected ? 0 : -1}
      onClick={() => select(section)}
    >
      <Icon icon={SECTION_ICONS[section]} size="sm" />
      {t(`settings.sections.${section}`)}
    </button>
  );
}
