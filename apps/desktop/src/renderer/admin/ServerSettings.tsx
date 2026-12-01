// The server settings, as tabs (WAI-ARIA tabs pattern: the arrows, Home and End move
// between tabs and show each). Moderators see the members, whom they may remove, and the
// bans; admins and owners also roles, invitations, the audit log and the server's icon.
// The server's name comes from the host's configuration, so it is shown read-only, with
// the version the server runs.

import type { Member } from '@partycast/protocol';
import { type KeyboardEvent, type ReactNode, useId, useState } from 'react';

import { useI18n } from '../i18n/context';
import { Dialog } from '../ui/Dialog';
import { rovingIndex } from '../ui/roving';
import { AuditLogTab } from './AuditLogTab';
import { BansTab } from './BansTab';
import { InvitationsTab } from './InvitationsTab';
import { MembersTab } from './MembersTab';
import { canManageServer } from './roles';
import { ServerIconField } from './ServerIconField';
import { ServerVersionNote } from './ServerVersion';
import type { AdminServer } from './server';
import { WelcomeChannelField } from './WelcomeChannelField';

export const SETTINGS_TABS = ['members', 'bans', 'invitations', 'audit'] as const;

export type SettingsTab = (typeof SETTINGS_TABS)[number];

/** The tabs `me` may see: every one for admins, members and bans for moderators. */
export function settingsTabs(me: Member | undefined): readonly SettingsTab[] {
  return canManageServer(me) ? SETTINGS_TABS : ['members', 'bans'];
}

export interface SettingsProps {
  readonly server: AdminServer;
  close(): void;
}

export function ServerSettings({ server, close }: SettingsProps) {
  const { t } = useI18n();
  const ids = useId();
  const [chosen, setTab] = useState<SettingsTab>('members');
  // While an invitation is created, its one-time link must not be lost to a close or a tab.
  const [busy, setBusy] = useState(false);
  const closeUnlessBusy = () => (busy ? undefined : close());
  const title = t('admin.settings.title');
  const tabs = settingsTabs(server.state.me);
  // A demotion can take the chosen tab away.
  const tab = tabs.includes(chosen) ? chosen : 'members';
  const admin = canManageServer(server.state.me);
  return (
    <Dialog options={{ label: title, close: closeUnlessBusy, className: 'settings', bare: true }}>
      <SettingsHeader title={title} close={close} busy={busy} />
      <ServerName name={server.connection.server.name}>
        {admin ? <ServerIconField server={server} /> : null}
        {admin && server.state.approvals ? <WelcomeChannelField server={server} /> : null}
        {admin ? <ServerVersionNote rest={server.connection.rest} /> : null}
      </ServerName>
      <TabList
        ids={ids}
        tabs={tabs}
        selected={tab}
        select={(next) => (busy ? undefined : setTab(next))}
      />
      <section
        id={`${ids}-${tab}-panel`}
        role="tabpanel"
        aria-labelledby={`${ids}-${tab}`}
        className="settings__panel"
      >
        <TabPanel tab={tab} server={server} busy={setBusy} />
      </section>
    </Dialog>
  );
}

interface TabPanelProps {
  readonly tab: SettingsTab;
  readonly server: AdminServer;
  busy(pending: boolean): void;
}

/** The title, and Close, which waits while an invitation is created. */
function SettingsHeader(props: { title: string; close(): void; busy: boolean }) {
  const { t } = useI18n();
  return (
    <header className="settings__header">
      <h2 className="dialog__title">{props.title}</h2>
      <button
        type="button"
        className="button button--small button--quiet"
        disabled={props.busy}
        onClick={props.close}
      >
        {t('admin.close')}
      </button>
    </header>
  );
}

function TabPanel({ tab, server, busy }: TabPanelProps) {
  switch (tab) {
    case 'members':
      return <MembersTab server={server} />;
    case 'bans':
      return <BansTab server={server} />;
    case 'invitations':
      return <InvitationsTab server={server} busy={busy} />;
    default:
      return <AuditLogTab server={server} />;
  }
}

/** The name, as the host configured it, with why it cannot be changed here. */
function ServerName({ name, children }: { name: string; children: ReactNode }) {
  const { t } = useI18n();
  const id = useId();
  return (
    <div className="settings__name">
      <label className="field-label" htmlFor={id}>
        {t('admin.settings.name')}
      </label>
      <input id={id} className="text-input" value={name} readOnly aria-describedby={`${id}-hint`} />
      <p id={`${id}-hint`} className="field-hint">
        {t('admin.settings.nameHint')}
      </p>
      {children}
    </div>
  );
}

interface TabListProps {
  readonly ids: string;
  readonly tabs: readonly SettingsTab[];
  readonly selected: SettingsTab;
  select(tab: SettingsTab): void;
}

/** The tab an arrow, Home or End moves to from `selected`, wrapping at either end. */
export function tabAfter(
  key: string,
  selected: SettingsTab,
  tabs: readonly SettingsTab[] = SETTINGS_TABS,
): SettingsTab | undefined {
  const current = tabs.indexOf(selected);
  const options = { orientation: 'horizontal', wrap: true } as const;
  const next = rovingIndex(key, current, tabs.length, options);
  return next === undefined ? undefined : tabs[next];
}

function tabKeys({ ids, tabs, selected, select }: TabListProps) {
  return (event: KeyboardEvent<HTMLDivElement>) => {
    const tab = tabAfter(event.key, selected, tabs);
    if (tab) {
      event.preventDefault();
      select(tab);
      document.getElementById(`${ids}-${tab}`)?.focus();
    }
  };
}

function TabList(props: TabListProps) {
  const { t } = useI18n();
  const { ids, tabs, selected, select } = props;
  return (
    <div
      role="tablist"
      aria-label={t('admin.settings.sections')}
      className="tabs"
      onKeyDown={tabKeys(props)}
    >
      {tabs.map((tab) => (
        <button
          key={tab}
          id={`${ids}-${tab}`}
          type="button"
          role="tab"
          className="tabs__tab"
          aria-selected={tab === selected}
          aria-controls={tab === selected ? `${ids}-${tab}-panel` : undefined}
          tabIndex={tab === selected ? 0 : -1}
          data-autofocus={tab === selected ? true : undefined}
          onClick={() => select(tab)}
        >
          {t(`admin.settings.${tab}`)}
        </button>
      ))}
    </div>
  );
}
