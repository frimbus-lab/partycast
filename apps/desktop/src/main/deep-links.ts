import { app } from 'electron';

import { APP_LINK_SCHEME } from './servers/invitation';
import type { InvitationInbox } from './servers/invitation-inbox';

/**
 * Delivers `partycast://` links to `inbox`: from the command line this process started
 * with, from later launches (`second-instance`, Windows and Linux) and from macOS
 * `open-url`. Must run before the `ready` event, so no macOS link is missed.
 *
 * Only a packaged app in its default profile registers itself as the link handler (the
 * installer also registers the scheme). The operating system has one handler per scheme,
 * so development builds, tests and isolated profiles (`--user-data-dir`) never take it;
 * there, pass a link on the command line instead.
 */
export function receiveAppLinks(inbox: InvitationInbox, isolatedProfile: boolean): void {
  if (app.isPackaged && !isolatedProfile && !app.setAsDefaultProtocolClient(APP_LINK_SCHEME)) {
    console.warn(`Could not register PartyCast as the handler of ${APP_LINK_SCHEME}:// links`);
  }
  app.on('open-url', (event, url) => {
    event.preventDefault();
    inbox.offer([url]);
  });
  app.on('second-instance', (_event, argv) => inbox.offer(argv));
  inbox.offer(process.argv);
}
