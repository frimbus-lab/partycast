import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

import { app, protocol, type Session } from 'electron';

import {
  CONTENT_SECURITY_POLICY,
  isPermissionGranted,
  isRequestAllowed,
  rendererFile,
} from './policy';

/** Must run before the `ready` event. */
export function registerAppScheme(): void {
  protocol.registerSchemesAsPrivileged([
    { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } },
  ]);
}

/** Serves the built renderer from `rendererDir` on `app://renderer/`, refusing path traversal. */
export function serveRenderer(rendererDir: string): void {
  const root = resolve(rendererDir);
  protocol.handle('app', async (request) => {
    const target = rendererFile(root, request.url);
    if (!target) {
      return notFound();
    }
    try {
      const body = await readFile(target.file);
      return new Response(body, {
        headers: {
          'Content-Type': target.contentType,
          'Content-Security-Policy': CONTENT_SECURITY_POLICY,
        },
      });
    } catch {
      return notFound();
    }
  });
}

function notFound(): Response {
  return new Response('Not found', { status: 404 });
}

/**
 * Denies every permission `isPermissionGranted` does not allow for `appOrigin`, and every
 * network request outside `allowedOrigins`. Joined servers are added to the allowlist as the
 * client learns them.
 */
export function hardenSession(
  session: Session,
  appOrigin: string,
  allowedOrigins: readonly string[],
): void {
  session.setPermissionRequestHandler((_contents, permission, callback, details) =>
    callback(isPermissionGranted(permission, details.requestingUrl, appOrigin)),
  );
  session.setPermissionCheckHandler((_contents, permission, requestingOrigin) =>
    isPermissionGranted(permission, requestingOrigin, appOrigin),
  );
  session.webRequest.onBeforeRequest((details, callback) => {
    callback({ cancel: !isRequestAllowed(details.url, allowedOrigins) });
  });
}

/** No navigation, pop-ups or embedded webviews in any window. */
export function hardenWebContents(): void {
  app.on('web-contents-created', (_event, contents) => {
    contents.on('will-navigate', (event) => event.preventDefault());
    contents.on('will-attach-webview', (event) => event.preventDefault());
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  });
}
