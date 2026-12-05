import { join, resolve, sep } from 'node:path';

import { fc, test } from '@fast-check/vitest';
import { describe, expect, it } from 'vitest';

import {
  APP_ORIGIN,
  CONTENT_SECURITY_POLICY,
  fontRequest,
  isPermissionGranted,
  isRequestAllowed,
  originOf,
  rendererFile,
} from './policy';

const ROOT = resolve('/opt/partycast/renderer');
const httpUrl = fc.webUrl({ withQueryParameters: true, withFragments: true });
const pathSegment = fc.oneof(
  fc.constantFrom(
    '..',
    '.',
    '%2e%2e',
    '%2E%2E%2F',
    '..%2f',
    '..%5c',
    'index.html',
    'a.js',
    '%',
    '%E0%A4%A',
  ),
  fc.webSegment(),
);

/** `isPermissionGranted`, asked the way the session handlers ask it. */
function granted(
  permission: string,
  url: string | undefined,
  appOrigin: string,
  mediaTypes: readonly string[] = [],
  capture?: () => boolean,
): boolean {
  return isPermissionGranted({
    permission,
    url,
    appOrigin,
    mediaTypes,
    ...(capture ? { capture } : {}),
  });
}

describe('originOf', () => {
  test.prop([httpUrl])('matches URL.origin for web URLs', (url) => {
    expect(originOf(url)).toBe(new URL(url).origin);
  });

  it('keeps the host of custom schemes, whose WHATWG origin is opaque', () => {
    expect(originOf('app://renderer/index.html?x#y')).toBe(APP_ORIGIN);
    expect(originOf('ws://localhost:5173/')).toBe('ws://localhost:5173');
  });
});

describe('isRequestAllowed (ADR 0008: default deny)', () => {
  test.prop([httpUrl])('blocks every origin that is not allowlisted', (url) => {
    expect(isRequestAllowed(url, new Set([APP_ORIGIN, 'https://amigos.example.com:8443']))).toBe(
      originOf(url) === 'https://amigos.example.com:8443',
    );
  });

  test.prop([httpUrl])('allows any path on an allowlisted origin', (url) => {
    expect(isRequestAllowed(url, new Set([originOf(url)]))).toBe(true);
  });

  it.each([
    'app://renderer/assets/index.js',
    'data:image/png;base64,AAAA',
    'blob:app://renderer/1b4e28ba',
    'devtools://devtools/bundled/inspector.html',
  ])('allows the local URL %s', (url) => {
    expect(isRequestAllowed(url, new Set())).toBe(true);
  });

  it('allows the dev server hot-reload socket only when allowlisted', () => {
    expect(isRequestAllowed('ws://localhost:5173/', new Set())).toBe(false);
    expect(isRequestAllowed('ws://localhost:5173/', new Set(['ws://localhost:5173']))).toBe(true);
  });
});

describe('isPermissionGranted (ADR 0008: narrow capture permission)', () => {
  it('grants screen capture to the app itself, only once the person chose a source', () => {
    const chosen = () => true;
    const url = `${APP_ORIGIN}/index.html`;
    expect(granted('display-capture', url, APP_ORIGIN, ['video'], chosen)).toBe(true);
    expect(granted('display-capture', APP_ORIGIN, APP_ORIGIN, [], chosen)).toBe(true);
    expect(granted('display-capture', url, APP_ORIGIN, ['video'])).toBe(false);
    expect(granted('display-capture', url, APP_ORIGIN, [], () => false)).toBe(false);
  });

  it('grants the microphone and camera to the app itself, and nothing else as media', () => {
    expect(granted('media', APP_ORIGIN, APP_ORIGIN, ['audio'])).toBe(true);
    expect(granted('media', APP_ORIGIN, APP_ORIGIN, ['audio', 'video'])).toBe(true);
    expect(granted('media', APP_ORIGIN, APP_ORIGIN, ['unknown'])).toBe(false);
    expect(granted('media', APP_ORIGIN, APP_ORIGIN, [])).toBe(false);
    expect(granted('media', APP_ORIGIN, APP_ORIGIN)).toBe(false);
    expect(granted('media', 'https://evil.example', APP_ORIGIN, ['audio'])).toBe(false);
  });

  it('grants full screen to the app itself, for a stream, and to no other origin', () => {
    expect(granted('fullscreen', `${APP_ORIGIN}/index.html`, APP_ORIGIN)).toBe(true);
    expect(granted('fullscreen', 'https://evil.example', APP_ORIGIN)).toBe(false);
    expect(granted('fullscreen', undefined, APP_ORIGIN)).toBe(false);
  });

  test.prop([
    fc
      .string()
      .filter((permission) => !['display-capture', 'media', 'fullscreen'].includes(permission)),
  ])('denies every other permission', (permission) => {
    expect(granted(permission, APP_ORIGIN, APP_ORIGIN)).toBe(false);
  });

  test.prop([httpUrl, fc.subarray(['audio', 'video'], { minLength: 1 })])(
    'denies the microphone and camera to any other origin',
    (url, types) => {
      expect(granted('media', url, APP_ORIGIN, types)).toBe(false);
    },
  );

  test.prop([httpUrl])('denies screen capture to any other origin', (url) => {
    expect(granted('display-capture', url, APP_ORIGIN, [], () => true)).toBe(false);
  });

  it.each(['clipboard-read', 'clipboard-sanitized-write'])(
    'denies %s even to the app: the main process copies invitation links itself',
    (permission) => {
      expect(granted(permission, APP_ORIGIN, APP_ORIGIN)).toBe(false);
    },
  );

  it('denies a request without a requesting URL', () => {
    expect(granted('display-capture', undefined, APP_ORIGIN)).toBe(false);
  });
});

describe('rendererFile (ADR 0008: local origin)', () => {
  it('serves index.html for the root and known file types below the root', () => {
    expect(rendererFile(ROOT, `${APP_ORIGIN}/`)).toEqual({
      file: join(ROOT, 'index.html'),
      contentType: 'text/html; charset=utf-8',
    });
    expect(rendererFile(ROOT, `${APP_ORIGIN}/assets/index-x1.js?v=1`)).toEqual({
      file: join(ROOT, 'assets', 'index-x1.js'),
      contentType: 'text/javascript; charset=utf-8',
    });
  });

  it('serves background blur’s WebAssembly and model, so it compiles from the app (ADR 0037)', () => {
    expect(rendererFile(ROOT, `${APP_ORIGIN}/assets/vision-x1.wasm`)).toEqual({
      file: join(ROOT, 'assets', 'vision-x1.wasm'),
      contentType: 'application/wasm',
    });
    expect(rendererFile(ROOT, `${APP_ORIGIN}/assets/selfie-x1.tflite`)?.contentType).toBe(
      'application/octet-stream',
    );
  });

  it('allows the bundle’s own scripts and WebAssembly, and never eval', () => {
    const directives = CONTENT_SECURITY_POLICY.split('; ');
    expect(directives).toContain("script-src 'self' 'wasm-unsafe-eval'");
    expect(CONTENT_SECURITY_POLICY).not.toContain("'unsafe-eval'");
    expect(CONTENT_SECURITY_POLICY).not.toContain("'unsafe-inline'");
  });

  it.each([
    'app://evil/index.html',
    'https://renderer/index.html',
    `${APP_ORIGIN}/%2e%2e%2fsecret.html`,
    `${APP_ORIGIN}/assets/..%2f..%2fsecret.js`,
    `${APP_ORIGIN}/assets/`,
    `${APP_ORIGIN}/main.mjs`,
    `${APP_ORIGIN}/index.html.map`,
    `${APP_ORIGIN}/%`,
    `${APP_ORIGIN}/assets/%E0%A4%A.js`,
  ])('refuses %s', (url) => {
    expect(rendererFile(ROOT, url)).toBeUndefined();
  });

  test.prop([fc.array(pathSegment, { maxLength: 6 })])(
    'never resolves a file outside the root',
    (segments) => {
      const target = rendererFile(ROOT, `${APP_ORIGIN}/${segments.join('/')}`);
      if (target) {
        expect(target.file.startsWith(ROOT + sep)).toBe(true);
      }
    },
  );
});

describe('custom fonts', () => {
  const id = 'a'.repeat(64);

  it('are served only as app://fonts/<sha256>.<format>', () => {
    expect(fontRequest(`app://fonts/${id}.woff2`)).toEqual({
      id,
      format: 'woff2',
      contentType: 'font/woff2',
    });
    expect(fontRequest(`app://fonts/${id}.otf`)?.contentType).toBe('font/otf');
    for (const url of [
      `app://fonts/${id}.svg`,
      `app://fonts/${id.slice(1)}.ttf`,
      `app://fonts/x/${id}.ttf`,
      `app://fonts/${id}.ttf?x=1`,
      `app://renderer/${id}.ttf`,
      `https://fonts.example/${id}.ttf`,
    ]) {
      expect(fontRequest(url)).toBeUndefined();
    }
  });

  it('load from the app only, never the network', () => {
    expect(CONTENT_SECURITY_POLICY).toContain("font-src 'self' app://fonts");
  });
});
