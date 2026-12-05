// The app in a voice channel, for the specs that run against a real LiveKit
// (`mise run test:desktop-voice`): joined to the server, in voice, and the parts of the
// screen those specs look at.

import { type ElectronApplication, expect, type Page } from '@playwright/test';

import { steadySources } from './picker';
import { withApp } from './support';

/** Joining waits on LiveKit and its webhook to the server; a video waits on its first frame. */
export const MEDIA_TIMEOUT = 20_000;

/**
 * Chromium's fake microphones and cameras, two of each, so a camera can be switched. Not
 * `--use-fake-ui-for-media-stream`: Chromium then answers `getDisplayMedia()` itself,
 * around the capture gate.
 */
const FAKE_DEVICES = ['--use-fake-device-for-media-stream=device-count=2'];

export const voicePanel = (page: Page) => page.getByRole('region', { name: 'Voice', exact: true });
/** The voice view, the main area while in voice. */
export const stage = (page: Page) => page.getByRole('main', { name: 'Voice view' });
/** The streams watched in the voice view, while any is. */
export const streams = (page: Page) => stage(page).getByRole('list', { name: /^Watching \d/ });
export const member = (page: Page, name: string) =>
  page.getByRole('region', { name: 'Voice channels' }).locator('[data-voice-member]', {
    hasText: name,
  });
/** The LIVE badge or the camera mark beside a member in the sidebar: watchable or not. */
export const liveMark = (page: Page, name: string, kind: 'screen' | 'camera') =>
  member(page, name).locator(`.watch-video--${kind}`);

export interface VoiceAppOptions {
  readonly profile: string;
  readonly nickname: string;
  /** A web invitation link to the server. */
  readonly invitation: string;
  /** The voice channel to join. */
  readonly channel: string;
  /** Runs once the app is open, before it joins the server. */
  readonly prepare?: (page: Page) => Promise<void>;
  /** More Chromium switches for the app, after the fake devices. */
  readonly args?: readonly string[];
}

/** Opens the app on a profile, joined to the server, in voice in a channel. */
export function inVoiceChannel<T>(
  options: VoiceAppOptions,
  run: (page: Page, app: ElectronApplication) => Promise<T>,
) {
  const link = options.invitation.replace(/^http:/, 'partycast:');
  return withApp(
    options.profile,
    async (page, app) => {
      await steadySources(app);
      await options.prepare?.(page);
      await page.getByLabel('Your nickname').fill(options.nickname);
      await page.getByRole('button', { name: 'Join server' }).click();
      await expect(page.getByRole('status').first()).toHaveText('Connected', { timeout: 15_000 });
      await page.getByRole('button', { name: new RegExp(`^Join ${options.channel}`) }).click();
      await expect(voicePanel(page).getByRole('status').first()).toHaveText('Voice connected', {
        timeout: MEDIA_TIMEOUT,
      });
      return run(page, app);
    },
    [link, ...FAKE_DEVICES, ...(options.args ?? [])],
  );
}
