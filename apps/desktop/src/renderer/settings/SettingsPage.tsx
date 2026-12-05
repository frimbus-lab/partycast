// The frame both settings pages share, the User Settings (ADR 0011) and a server's
// settings: a full-window page under the title bar, its sections as tabs down a side
// column like the channel sidebar (WAI-ARIA tabs pattern: the arrows, Home and End move
// between them and show each), a search above them where the page has one, the chosen
// one in a single scrolling column beside it, and a ring with Esc under it that closes
// the page.

import type { LucideIcon } from 'lucide-react';
import { Fragment, type KeyboardEvent, type ReactNode } from 'react';

import { useI18n } from '../i18n/context';
import { Icon } from '../ui/Icon';
import { CloseIcon } from '../ui/icons';
import { rovingIndex } from '../ui/roving';

/** How a section shows in the tabs. */
export interface SectionLook {
  readonly label: string;
  readonly icon: LucideIcon;
  /** A label that starts a group of sections, shown above this one. */
  readonly group?: string;
}

export interface SettingsFrame<T extends string> {
  /** The prefix of every id the page uses: `-title`, `-panel`, `-<section>`. */
  readonly ids: string;
  /** The page's name, above the tabs. */
  readonly title: string;
  readonly sections: readonly T[];
  readonly selected: T;
  look(section: T): SectionLook;
  select(section: T): void;
  /** Closes the page; `closeDisabled` holds it open, as while an invitation is made. */
  close(): void;
  readonly closeDisabled?: boolean;
  /** A search over the sections' settings, above their tabs. */
  readonly search?: ReactNode;
}

/** The navigation and the chosen section's panel, with its heading and the close ring. */
export function SettingsPage<T extends string>({
  frame,
  children,
}: {
  frame: SettingsFrame<T>;
  children: ReactNode;
}) {
  const { ids, title, selected } = frame;
  return (
    <>
      <nav className="settings-page__nav">
        <h2 id={`${ids}-title`} className="section-title">
          {title}
        </h2>
        {frame.search}
        <SectionTabs frame={frame} />
      </nav>
      <div className="settings-page__content">
        <section
          id={`${ids}-panel`}
          role="tabpanel"
          aria-labelledby={`${ids}-${selected}`}
          className="settings-page__panel"
        >
          <h1 className="settings-page__heading">{frame.look(selected).label}</h1>
          {children}
        </section>
        <CloseButton close={frame.close} disabled={frame.closeDisabled ?? false} />
      </div>
    </>
  );
}

/** A ring with Esc under it, as people know it from other apps. */
function CloseButton({ close, disabled }: { close: () => void; disabled: boolean }) {
  const { t } = useI18n();
  return (
    <button type="button" className="settings-page__close" disabled={disabled} onClick={close}>
      <span className="settings-page__close-ring">
        <CloseIcon />
      </span>
      <span aria-hidden="true">{t('settings.escape')}</span>
      <span className="visually-hidden">{t('settings.close')}</span>
    </button>
  );
}

/** Shows and focuses the section an arrow, Home or End moves to. */
function tabKeys<T extends string>({ ids, sections, selected, select }: SettingsFrame<T>) {
  return (event: KeyboardEvent<HTMLDivElement>) => {
    const current = sections.indexOf(selected);
    const options = { orientation: 'vertical', wrap: true } as const;
    const next = rovingIndex(event.key, current, sections.length, options);
    const section = next === undefined ? undefined : sections[next];
    if (section) {
      event.preventDefault();
      select(section);
      document.getElementById(`${ids}-${section}`)?.focus();
    }
  };
}

function SectionTabs<T extends string>({ frame }: { frame: SettingsFrame<T> }) {
  const { ids, sections, selected } = frame;
  return (
    <div
      role="tablist"
      aria-orientation="vertical"
      aria-labelledby={`${ids}-title`}
      className="settings-page__tabs"
      onKeyDown={tabKeys(frame)}
    >
      {sections.map((section) => {
        const look = frame.look(section);
        return (
          <Fragment key={section}>
            {look.group ? (
              // A visual label: the tabs' own names say what each is to a screen reader.
              <span className="section-title settings-page__group-label" aria-hidden="true">
                {look.group}
              </span>
            ) : null}
            <SectionTab
              id={`${ids}-${section}`}
              tab={{ look, selected: section === selected, panel: `${ids}-panel` }}
              select={() => frame.select(section)}
            />
          </Fragment>
        );
      })}
    </div>
  );
}

interface SectionTabProps {
  readonly id: string;
  readonly tab: { readonly look: SectionLook; readonly selected: boolean; readonly panel: string };
  select(): void;
}

function SectionTab({ id, tab: { look, selected, panel }, select }: SectionTabProps) {
  return (
    <button
      id={id}
      type="button"
      role="tab"
      className="settings-page__tab"
      aria-selected={selected}
      aria-controls={selected ? panel : undefined}
      tabIndex={selected ? 0 : -1}
      data-autofocus={selected ? true : undefined}
      onClick={select}
    >
      <Icon icon={look.icon} />
      {look.label}
    </button>
  );
}
