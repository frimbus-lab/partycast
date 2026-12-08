// A server's settings: a full-window page (settings/SettingsPage.tsx, as the User
// Settings are) and a modal dialog over the app. Moderators see the server's name, the
// members, whom they may remove, and the bans; admins and owners also roles, the icon,
// the welcome channel, invitations, access (the server password) and the audit log. The
// server's name comes from the host's configuration, so it is shown read-only, with the
// version the server runs.

import type { Member } from '@partycast/protocol';
import { Ban, DoorOpen, Info, ScrollText, Ticket, Users } from 'lucide-react';
import { type ReactNode, useId, useState } from 'react';

import { useI18n } from '../i18n/context';
import { type SettingsFrame, SettingsPage } from '../settings/SettingsPage';
import { Dialog } from '../ui/Dialog';
import { Field } from '../ui/fields';
import { AccessTab } from './AccessTab';
import { AuditLogTab } from './AuditLogTab';
import { BansTab } from './BansTab';
import { InvitationsTab } from './InvitationsTab';
import { MembersTab } from './MembersTab';
import { canManageServer } from './roles';
import { ServerIconField } from './ServerIconField';
import { ServerVersionNote } from './ServerVersion';
import type { AdminServer } from './server';
import { WelcomeChannelField } from './WelcomeChannelField';

export const SERVER_SECTIONS = [
  'overview',
  'members',
  'bans',
  'invitations',
  'access',
  'audit',
] as const;

export type ServerSection = (typeof SERVER_SECTIONS)[number];

const ICONS = {
  overview: Info,
  members: Users,
  bans: Ban,
  invitations: Ticket,
  access: DoorOpen,
  audit: ScrollText,
};

/** The sections `me` may see: every one for admins; the overview, members and bans else. */
export function serverSections(me: Member | undefined): readonly ServerSection[] {
  return canManageServer(me) ? SERVER_SECTIONS : ['overview', 'members', 'bans'];
}

export interface SettingsProps {
  readonly server: AdminServer;
  /** The section shown first: the overview unless the opener asks for another. */
  readonly section?: ServerSection | undefined;
  close(): void;
}

export function ServerSettings({ server, section = 'overview', close }: SettingsProps) {
  const { t } = useI18n();
  const ids = useId();
  const [chosen, setChosen] = useState<ServerSection>(section);
  // While an invitation is created, its one-time link must not be lost to a close or a tab.
  const [busy, setBusy] = useState(false);
  const title = t('admin.settings.title');
  const sections = serverSections(server.state.me);
  // A demotion can take the chosen section away.
  const selected = sections.includes(chosen) ? chosen : 'overview';
  const frame: SettingsFrame<ServerSection> = {
    ids,
    title,
    sections,
    selected,
    look: (shown) => ({ label: t(`admin.settings.${shown}`), icon: ICONS[shown] }),
    select: (next) => (busy ? undefined : setChosen(next)),
    close,
    closeDisabled: busy,
  };
  return (
    <Dialog
      options={{
        label: title,
        close: () => (busy ? undefined : close()),
        className: 'settings-page server-settings',
        page: true,
        bare: true,
      }}
    >
      <SettingsPage frame={frame}>
        <SectionBody section={selected} server={server} busy={setBusy} />
      </SettingsPage>
    </Dialog>
  );
}

interface SectionBodyProps {
  readonly section: ServerSection;
  readonly server: AdminServer;
  busy(pending: boolean): void;
}

function SectionBody({ section, server, busy }: SectionBodyProps) {
  switch (section) {
    case 'overview':
      return <Overview server={server} />;
    case 'members':
      return <MembersTab server={server} />;
    case 'bans':
      return <BansTab server={server} />;
    case 'invitations':
      return <InvitationsTab server={server} busy={busy} />;
    case 'access':
      return <AccessTab server={server} />;
    default:
      return <AuditLogTab server={server} />;
  }
}

/** The name, and for admins the icon, the welcome channel and the version. */
function Overview({ server }: { server: AdminServer }) {
  const admin = canManageServer(server.state.me);
  return (
    <ServerName name={server.connection.server.name}>
      {admin ? <ServerIconField server={server} /> : null}
      {admin && server.state.approvals ? <WelcomeChannelField server={server} /> : null}
      {admin ? <ServerVersionNote rest={server.connection.rest} /> : null}
    </ServerName>
  );
}

/** The name, as the host configured it, with why it cannot be changed here. */
function ServerName({ name, children }: { name: string; children: ReactNode }) {
  const { t } = useI18n();
  const id = useId();
  return (
    <div className="server-settings__overview">
      <div className="user-settings__field">
        <Field id={id} label={t('admin.settings.name')}>
          <input
            id={id}
            className="text-input server-settings__name"
            value={name}
            readOnly
            aria-describedby={`${id}-hint`}
          />
        </Field>
        <p id={`${id}-hint`} className="field-hint">
          {t('admin.settings.nameHint')}
        </p>
      </div>
      {children}
    </div>
  );
}
