// The inboxes for links the operating system hands the app (`deep-links.ts`): invitations,
// pairing links and recovery links. Each tells the main window when one waits; a link
// opened while the window is hidden in the tray shows it.

import { IpcChannel } from '../shared/api';
import { PairingLinks } from './linking/links';
import { RecoveryLinks } from './recovery/links';
import { InvitationInbox } from './servers/invitation-inbox';

/** The three inboxes; `notify` shows the window and sends it the channel named. */
export function appLinkInboxes(notify: (channel: string) => void) {
  return {
    inbox: new InvitationInbox(() => notify(IpcChannel.invitationAvailable)),
    pairingLinks: new PairingLinks(() => notify(IpcChannel.linkingLinkAvailable)),
    recoveryLinks: new RecoveryLinks(() => notify(IpcChannel.recoveryAvailable)),
  };
}
