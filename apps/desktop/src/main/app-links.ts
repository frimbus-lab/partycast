// The inboxes for links the operating system hands the app (`deep-links.ts`): invitations,
// pairing links and recovery links. Each tells the main window when one waits; a link
// opened while the window is hidden in the tray shows it.

import { PairingLinks } from './linking/links';
import { RecoveryLinks } from './recovery/links';
import { InvitationInbox } from './servers/invitation-inbox';

/** The event that tells the main window a link waits, for it to take (shared/api.ts). */
type LinkWaits = 'servers:onInvitation' | 'linking:onLink' | 'recovery:onLink';

/** The three inboxes; `notify` shows the window and sends it the event named. */
export function appLinkInboxes(notify: (event: LinkWaits) => void) {
  return {
    inbox: new InvitationInbox(() => notify('servers:onInvitation')),
    pairingLinks: new PairingLinks(() => notify('linking:onLink')),
    recoveryLinks: new RecoveryLinks(() => notify('recovery:onLink')),
  };
}
