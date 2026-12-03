import { app } from 'electron';

import { APP_LINK_SCHEME } from './servers/invitation';

/** Takes the app links it knows among a command line or an `open-url` URL. */
export interface AppLinkReceiver {
  offer(args: readonly string[]): void;
}

/**
 * Delivers `partycast://` links to each of `inboxes` (invitations, pairing links): from the command line this process started
 * with, from later launches (`second-instance`, Windows and Linux) and from macOS
 * `open-url`. Must run before the `ready` event, so no macOS link is missed.
 *
 * Only a packaged app in its default profile registers itself as the link handler (the
 * installer also registers the scheme). The operating system has one handler per scheme,
 * so development builds, tests and isolated profiles (`--user-data-dir`) never take it;
 * there, pass a link on the command line instead.
 */
export function receiveAppLinks(
  inboxes: readonly AppLinkReceiver[],
  isolatedProfile: boolean,
): void {
  const offer = (args: readonly string[]) => {
    for (const inbox of inboxes) {
      inbox.offer(args);
    }
  };
  if (app.isPackaged && !isolatedProfile && !app.setAsDefaultProtocolClient(APP_LINK_SCHEME)) {
    console.warn(`Could not register PartyCast as the handler of ${APP_LINK_SCHEME}:// links`);
  }
  app.on('open-url', (event, url) => {
    event.preventDefault();
    offer([url]);
  });
  app.on('second-instance', (_event, argv) => offer(argv));
  offer(process.argv);
}
