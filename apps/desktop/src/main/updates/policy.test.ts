import { describe, expect, it } from 'vitest';

import {
  errorSummary,
  type InstallContext,
  installMode,
  isNoRelease,
  isPackageType,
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
    packageType: undefined,
    appImage: undefined,
    appDir: undefined,
    execPath: 'C:\\Users\\a\\AppData\\Local\\Programs\\PartyCast\\PartyCast.exe',
    testFeed: false,
  };
  // What the AppImage runtime sets: the file, and where it is mounted.
  const appImage: InstallContext = {
    ...packaged,
    platform: 'linux',
    appImage: '/home/a/Applications/PartyCast-x86_64.AppImage',
    appDir: '/tmp/.mount_PartyCAbc123',
    execPath: '/tmp/.mount_PartyCAbc123/partycast',
  };
  const installed = (packageType: string): InstallContext => ({
    ...packaged,
    platform: 'linux',
    packageType,
    execPath: '/opt/PartyCast/partycast',
  });

  it('installs itself on Windows and from an AppImage', () => {
    expect(installMode(packaged)).toBe('automatic');
    expect(installMode({ ...packaged, execPath: 'C:\\Program Files\\PartyCast.exe' })).toBe(
      'automatic',
    );
    expect(installMode(appImage)).toBe('automatic');
    expect(installMode({ ...appImage, appDir: '/tmp/.mount_PartyCAbc123/' })).toBe('automatic');
  });

  it('opens the release page on macOS, which needs Developer ID signing to install', () => {
    expect(installMode({ ...packaged, platform: 'darwin' })).toBe('manual');
  });

  it.each(['deb', 'rpm', 'pacman', 'deb\n'])(
    'leaves a %j package to the package manager, telling the person instead',
    (packageType) => {
      expect(installMode(installed(packageType))).toBe('package');
    },
  );

  it('never treats a package as an AppImage, whatever it inherited', () => {
    // Started from a terminal that another AppImage opened: its variables come along.
    expect(installMode({ ...appImage, ...installed('deb') })).toBe('package');
    expect(installMode({ ...installed('rpm'), appImage: appImage.appImage })).toBe('package');
  });

  it('cannot update on Linux from neither an AppImage nor a package', () => {
    const unpacked: InstallContext = {
      ...packaged,
      platform: 'linux',
      execPath: '/opt/x/partycast',
    };
    expect(installMode(unpacked)).toBe('unavailable');
    expect(installMode({ ...unpacked, packageType: 'snap' })).toBe('unavailable');
    expect(installMode({ ...unpacked, packageType: '' })).toBe('unavailable');
    // `$APPIMAGE` of another app, inherited, without this executable inside its mount.
    expect(installMode({ ...unpacked, appImage: appImage.appImage })).toBe('unavailable');
    expect(
      installMode({ ...unpacked, appImage: appImage.appImage, appDir: '/tmp/.mount_Other' }),
    ).toBe('unavailable');
    expect(
      installMode({
        ...appImage,
        appDir: '/tmp/.mount_Party',
        execPath: '/tmp/.mount_PartyCAbc123/partycast',
      }),
    ).toBe('unavailable');
    expect(installMode({ ...appImage, appImage: '' })).toBe('unavailable');
  });

  it('reads the package format electron-builder wrote', () => {
    expect(isPackageType('pacman')).toBe(true);
    expect(isPackageType(' rpm\n')).toBe(true);
    expect(isPackageType(undefined)).toBe(false);
    expect(isPackageType('AppImage')).toBe(false);
    expect(isPackageType('debian')).toBe(false);
  });

  it('does nothing in development and test builds, unless a test feeds it', () => {
    expect(installMode({ ...packaged, packaged: false })).toBe('none');
    expect(installMode({ ...installed('deb'), packaged: false })).toBe('none');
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
