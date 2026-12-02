import { describe, expect, it } from 'vitest';

import { appAudioSupport, helperUnavailable, windowHandle } from './support';

const WINDOWS_11 = { platform: 'win32', release: '10.0.22631', helperInstalled: true };

describe('helperUnavailable', () => {
  it('runs on Windows 10 2004 and later, with the helper installed', () => {
    expect(helperUnavailable(WINDOWS_11)).toBeUndefined();
    expect(helperUnavailable({ ...WINDOWS_11, release: '10.0.19041' })).toBeUndefined();
    expect(helperUnavailable({ ...WINDOWS_11, helperInstalled: false })).toBe('missing');
  });

  it('says why it cannot elsewhere', () => {
    expect(helperUnavailable({ ...WINDOWS_11, release: '10.0.18363' })).toBe('oldWindows');
    expect(helperUnavailable({ ...WINDOWS_11, release: '6.3.9600' })).toBe('oldWindows');
    expect(helperUnavailable({ ...WINDOWS_11, release: 'odd' })).toBe('oldWindows');
    expect(helperUnavailable({ ...WINDOWS_11, platform: 'linux' })).toBe('unsupported');
    expect(helperUnavailable({ ...WINDOWS_11, platform: 'darwin' })).toBe('unsupported');
  });
});

describe('appAudioSupport', () => {
  it('offers it where it runs and the server allows audio', () => {
    expect(appAudioSupport(WINDOWS_11, true)).toBe('available');
    expect(appAudioSupport(WINDOWS_11, false)).toBe('notAllowed');
    expect(appAudioSupport({ ...WINDOWS_11, platform: 'linux' }, true)).toBe('unsupported');
  });
});

describe('windowHandle', () => {
  it('reads the handle of a window source', () => {
    expect(windowHandle('window:656170:0')).toBe('656170');
    expect(windowHandle('window:18446744073709551615:1')).toBe('18446744073709551615');
  });

  it.each([
    'screen:0:0',
    'window:0:0',
    'window:0656170:0',
    'window:-1:0',
    'window:656170',
    'window:656170:0:0',
    'window:18446744073709551616:0',
    ' window:1:0',
  ])('refuses %s', (id) => {
    expect(windowHandle(id)).toBeUndefined();
  });
});
