import { desktopCapturer, type Session } from 'electron';

import { originOf } from './security';

/**
 * Answers `getDisplayMedia()` from the app's own origin, after a user gesture, with
 * the primary screen. This is the narrow capture permission ADR 0008 requires; the
 * share picker replaces the fixed choice of screen.
 */
export function allowScreenCapture(session: Session, trustedOrigin: string): void {
  session.setDisplayMediaRequestHandler((request, callback) => {
    if (originOf(request.securityOrigin) !== trustedOrigin || !request.userGesture) {
      callback(null);
      return;
    }
    desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } }).then(
      ([screen]) => callback(screen ? { video: screen } : null),
      () => callback(null),
    );
  });
}
