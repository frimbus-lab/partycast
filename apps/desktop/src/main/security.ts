import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

import { app, protocol, type Session } from 'electron';

import type { CaptureGate } from './capture/gate';
import { CONTENT_SECURITY_POLICY, fontRequest, isPermissionGranted, rendererFile } from './policy';

/** Finds a custom font's file by its id; only fonts in the library are served. */
export type FontFiles = (id: string) => string | undefined;

/** Must run before the `ready` event. */
export function registerAppScheme(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: 'app',
      privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true },
    },
  ]);
}

/**
 * Serves the built renderer from `rendererDir` on `app://renderer/`, refusing path
 * traversal, and the custom fonts on `app://fonts/`.
 */
export function serveRenderer(
  rendererDir: string,
  fonts: { readonly file: FontFiles; readonly rendererOrigin: string },
): void {
  const root = resolve(rendererDir);
  protocol.handle('app', async (request) => {
    const font = fontRequest(request.url);
    const fontFile = font && fonts.file(font.id);
    // A font is loaded cross-origin, from app://fonts by app://renderer, so it needs CORS.
    const target =
      font && fontFile
        ? { file: fontFile, contentType: font.contentType, cors: fonts.rendererOrigin }
        : rendererFile(root, request.url);
    if (!target) {
      return notFound();
    }
    try {
      return new Response(await readFile(target.file), { headers: headersFor(target) });
    } catch {
      return notFound();
    }
  });
}

function headersFor(target: { contentType: string; cors?: string }): Record<string, string> {
  return {
    'Content-Type': target.contentType,
    'Content-Security-Policy': CONTENT_SECURITY_POLICY,
    ...(target.cors ? { 'Access-Control-Allow-Origin': target.cors } : {}),
  };
}

function notFound(): Response {
  return new Response('Not found', { status: 404 });
}

/**
 * Denies every permission `isPermissionGranted` does not allow for `appOrigin`, and every
 * network request the allowlist does not allow. Joined servers are added to the allowlist
 * as the client learns them. Screen capture takes the person's choice from `capture`: a
 * request uses it up, a check only looks.
 */
export function hardenSession(
  session: Session,
  appOrigin: string,
  allowlist: { allows(url: string): boolean },
  capture: Pick<CaptureGate, 'grant' | 'waiting'>,
): void {
  session.setPermissionRequestHandler((_contents, permission, callback, details) => {
    const mediaTypes = 'mediaTypes' in details ? (details.mediaTypes ?? []) : [];
    const url = details.requestingUrl;
    const grant = (media: readonly string[]) => capture.grant(media);
    callback(isPermissionGranted({ permission, url, appOrigin, mediaTypes, capture: grant }));
  });
  session.setPermissionCheckHandler((_contents, permission, url, details) => {
    const mediaTypes = details.mediaType ? [details.mediaType] : [];
    const capture_ = () => capture.waiting();
    return isPermissionGranted({ permission, url, appOrigin, mediaTypes, capture: capture_ });
  });
  session.webRequest.onBeforeRequest((details, callback) => {
    callback({ cancel: !allowlist.allows(details.url) });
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
