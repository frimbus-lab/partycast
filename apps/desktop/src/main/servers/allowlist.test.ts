import { fc, test } from '@fast-check/vitest';
import { describe, expect, it } from 'vitest';

import { APP_ORIGIN, CONNECT_SOURCES, CONTENT_SECURITY_POLICY } from '../policy';
import { serverOrigin } from '../test-support/arbitraries';
import { mediaOrigins, NetworkAllowlist, realtimeOrigin } from './allowlist';

const path = fc.webPath();

describe('NetworkAllowlist', () => {
  test.prop([serverOrigin, path])(
    'allows a joined server and its realtime socket',
    (origin, rest) => {
      const allowlist = new NetworkAllowlist([APP_ORIGIN]);
      expect(allowlist.allows(`${origin}${rest}`)).toBe(false);
      allowlist.addServer(origin);
      expect(allowlist.allows(`${origin}${rest}`)).toBe(true);
      expect(allowlist.allows(`${realtimeOrigin(origin)}/api/v1/realtime`)).toBe(true);
      expect(allowlist.allows(`${APP_ORIGIN}/index.html`)).toBe(true);
    },
  );

  test.prop([serverOrigin, path])('blocks a server again once it is forgotten', (origin, rest) => {
    const allowlist = new NetworkAllowlist([APP_ORIGIN]);
    allowlist.addServer(origin);
    allowlist.removeServer(origin);
    expect(allowlist.allows(`${origin}${rest}`)).toBe(false);
    expect(allowlist.allows(`${realtimeOrigin(origin)}/api/v1/realtime`)).toBe(false);
    expect(allowlist.allows(`${APP_ORIGIN}/index.html`)).toBe(true);
  });

  test.prop([serverOrigin, serverOrigin])('allows no other server', (joined, other) => {
    fc.pre(joined !== other);
    const allowlist = new NetworkAllowlist([]);
    allowlist.addServer(joined);
    expect(allowlist.allows(`${other}/api/v1/me`)).toBe(false);
    expect(allowlist.allows(`${realtimeOrigin(other)}/api/v1/realtime`)).toBe(false);
  });

  it('allows the LiveKit URL a joined server gives, until it changes or is forgotten', () => {
    const allowlist = new NetworkAllowlist([]);
    allowlist.addServer('https://amigos.example.com');
    allowlist.addServer('https://vizinhos.example.com');
    allowlist.setMedia('https://amigos.example.com', 'wss://lk.example.com/');
    allowlist.setMedia('https://vizinhos.example.com', 'https://lk.example.com/');
    expect(allowlist.allows('wss://lk.example.com/rtc?access_token=x')).toBe(true);
    expect(allowlist.allows('https://lk.example.com/rtc/validate')).toBe(true);
    allowlist.removeServer('https://amigos.example.com');
    expect(allowlist.allows('wss://lk.example.com/rtc')).toBe(true);
    allowlist.setMedia('https://vizinhos.example.com', undefined);
    expect(allowlist.allows('wss://lk.example.com/rtc')).toBe(false);
    expect(allowlist.allows('https://vizinhos.example.com/api/v1/me')).toBe(true);
  });

  it('pairs a LiveKit URL with its HTTP and WebSocket origins', () => {
    expect(mediaOrigins('wss://lk.example.com/')).toEqual([
      'https://lk.example.com',
      'wss://lk.example.com',
    ]);
    expect(mediaOrigins('http://127.0.0.1:7880/')).toEqual([
      'http://127.0.0.1:7880',
      'ws://127.0.0.1:7880',
    ]);
  });

  it('pairs each scheme with its WebSocket scheme, keeping host and port', () => {
    expect(realtimeOrigin('https://amigos.example.com')).toBe('wss://amigos.example.com');
    expect(realtimeOrigin('http://localhost:8480')).toBe('ws://localhost:8480');
    expect(realtimeOrigin('http://[::1]:1')).toBe('ws://[::1]:1');
  });
});

describe('connect-src (ADR 0008)', () => {
  it('is part of the policy', () => {
    expect(CONTENT_SECURITY_POLICY).toContain(`connect-src ${CONNECT_SOURCES.join(' ')};`);
  });

  it('allows secure origins and loopback plain text only', () => {
    expect(CONNECT_SOURCES).toEqual([
      "'self'",
      'https:',
      'wss:',
      'http://localhost:*',
      'ws://localhost:*',
      'http://127.0.0.1:*',
      'ws://127.0.0.1:*',
      'http://[::1]:*',
      'ws://[::1]:*',
    ]);
  });

  it('keeps scripts, styles and everything else local', () => {
    expect(CONTENT_SECURITY_POLICY).toContain("default-src 'self'");
    // Scripts from the bundle only; WebAssembly too, for background blur (ADR 0037).
    expect(CONTENT_SECURITY_POLICY).toContain("script-src 'self' 'wasm-unsafe-eval';");
    const others = CONTENT_SECURITY_POLICY.replace("'wasm-unsafe-eval'", '');
    expect(others).not.toMatch(/unsafe-|\s(\*|http:|ws:)[\s;]/);
  });
});
