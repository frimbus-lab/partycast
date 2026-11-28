import { describe, expect, it } from 'vitest';

import {
  errorSummary,
  type InstallContext,
  installMode,
  isNoRelease,
  isUpdateRequestAllowed,
} from './policy';

describe('the updater’s network', () => {
  it.each([
    'https://github.com/frimbus-lab/partycast/releases.atom',
    'https://github.com/frimbus-lab/partycast/releases/download/v1.0.0/latest.yml',
    'https://objects.githubusercontent.com/github-production-release-asset/1',
    'https://release-assets.githubusercontent.com/github-production-release-asset/1',
  ])('allows %s', (url) => {
    expect(isUpdateRequestAllowed(url)).toBe(true);
  });

  it.each([
    ['plain HTTP', 'http://github.com/frimbus-lab/partycast/releases.atom'],
    ['another host', 'https://example.com/latest.yml'],
    ['a look-alike host', 'https://github.com.example.com/latest.yml'],
    ['a subdomain', 'https://gist.github.com/x'],
    ['the API, which the GitHub provider does not use', 'https://api.github.com/repos/a/b'],
    ['another port', 'https://github.com:8443/x'],
    ['credentials', 'https://user:pass@github.com/x'],
    ['a joined server', 'https://amigos.example/api/v1/messages'],
    ['not a URL', 'github.com'],
  ])('refuses %s', (_name, url) => {
    expect(isUpdateRequestAllowed(url)).toBe(false);
  });
});

describe('how this copy installs updates', () => {
  const packaged: InstallContext = {
    platform: 'win32',
    packaged: true,
    appImage: undefined,
    testFeed: false,
  };

  it('installs itself on Windows and from an AppImage', () => {
    expect(installMode(packaged)).toBe('automatic');
    expect(installMode({ ...packaged, platform: 'linux', appImage: '/x.AppImage' })).toBe(
      'automatic',
    );
  });

  it('opens the release page on macOS, which needs Developer ID signing to install', () => {
    expect(installMode({ ...packaged, platform: 'darwin' })).toBe('manual');
  });

  it('cannot update on Linux outside an AppImage, which electron-updater does not serve', () => {
    expect(installMode({ ...packaged, platform: 'linux' })).toBe('unavailable');
  });

  it('does nothing in development and test builds, unless a test feeds it', () => {
    expect(installMode({ ...packaged, packaged: false })).toBe('none');
    expect(installMode({ ...packaged, platform: 'darwin', packaged: false, testFeed: true })).toBe(
      'automatic',
    );
  });
});

describe('updater errors in the log', () => {
  it('keep their first line only, without the response headers', () => {
    const error = new Error('HttpError: 404\nHeaders: {"set-cookie": ["_gh_sess=secret"]}');
    expect(errorSummary(error)).toBe('Error: HttpError: 404');
    expect(errorSummary('a'.repeat(400))).toHaveLength(300);
    expect(errorSummary(undefined)).toBe('undefined');
  });
});

describe('a feed with nothing to update to', () => {
  // As electron-updater 6.8.12 and builder-util-runtime 9.7.1 make them.
  const coded = (message: string, code: string) => Object.assign(new Error(message), { code });
  const httpError = (statusCode: number) =>
    Object.assign(new Error(`HttpError: ${statusCode}`), {
      name: 'HttpError',
      statusCode,
      code: `HTTP_ERROR_${statusCode}`,
    });

  it('is no release, not a failed check', () => {
    expect(isNoRelease(coded('No published versions on GitHub', 'ERR_XML_MISSED_ELEMENT'))).toBe(
      true,
    );
    expect(
      isNoRelease(coded('No published versions on GitHub', 'ERR_UPDATER_NO_PUBLISHED_VERSIONS')),
    ).toBe(true);
    expect(
      isNoRelease(
        coded(
          'Cannot find latest.yml in the latest release artifacts',
          'ERR_UPDATER_CHANNEL_FILE_NOT_FOUND',
        ),
      ),
    ).toBe(true);
  });

  it('leaves a missing feed, and real failures, failures', () => {
    expect(isNoRelease(httpError(404))).toBe(false);
    expect(isNoRelease(httpError(500))).toBe(false);
    expect(isNoRelease(coded('No element "title"', 'ERR_XML_MISSED_ELEMENT'))).toBe(false);
    expect(
      isNoRelease(coded('Cannot parse releases feed', 'ERR_UPDATER_INVALID_RELEASE_FEED')),
    ).toBe(false);
    expect(isNoRelease(new Error('net::ERR_INTERNET_DISCONNECTED'))).toBe(false);
    expect(isNoRelease('ERR_UPDATER_NO_PUBLISHED_VERSIONS')).toBe(false);
    expect(isNoRelease(null)).toBe(false);
  });
});
