// Whether video actually flows to an app in a voice channel, for the specs that run
// against a real LiveKit: what its peer connections receive, and the frames a watched
// stream's element shows; and sharing the virtual display.

import { type ElectronApplication, expect, type Page } from '@playwright/test';

import { nextPicker, shareFirstScreen } from './picker';
import { MEDIA_TIMEOUT, streams, voicePanel } from './voice-app';

declare global {
  interface Window {
    /** Every peer connection the app made, recorded by `recordConnections`. */
    peerConnections?: RTCPeerConnection[];
  }
}

/** Records the app's peer connections, to read what it receives from LiveKit. */
export async function recordConnections(page: Page): Promise<void> {
  await page.evaluate(() => {
    const Native = window.RTCPeerConnection;
    window.peerConnections = [];
    window.RTCPeerConnection = class extends Native {
      constructor(...args: ConstructorParameters<typeof RTCPeerConnection>) {
        super(...args);
        window.peerConnections?.push(this);
      }
    };
  });
}

/**
 * How many videos LiveKit sends the app now, from `getStats()`: inbound video streams
 * whose bytes grew over a second. A subscription that ended stops growing, even where
 * its transceiver stays for reuse.
 */
export const videosReceived = (page: Page) =>
  page.evaluate(async () => {
    const bytes = async () => {
      const counts = new Map<string, number>();
      for (const [index, connection] of (window.peerConnections ?? []).entries()) {
        // A full reconnect closes the connections before it; a closed one has no stats.
        if (connection.signalingState === 'closed') {
          continue;
        }
        for (const entry of (await connection.getStats()).values()) {
          if (entry.type === 'inbound-rtp' && entry.kind === 'video') {
            counts.set(`${index}:${entry.id}`, entry.bytesReceived ?? 0);
          }
        }
      }
      return counts;
    };
    const before = await bytes();
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    const after = await bytes();
    return [...after].filter(([id, count]) => count > (before.get(id) ?? 0)).length;
  });

/** The element showing `name`'s screen share among the streams watched. */
const sharedScreen = (page: Page, name: string) =>
  streams(page).getByLabel(`${name}’s screen`, { exact: true });

/** The width of the picture of `name`'s screen; above zero once frames arrive. */
export const pictureWidth = (page: Page, name: string) =>
  sharedScreen(page, name).evaluate((element: HTMLVideoElement) => element.videoWidth);

/** How many frames the element showing `name`'s screen presented over a second. */
export const framesShown = (page: Page, name: string) =>
  sharedScreen(page, name).evaluate(async (element: HTMLVideoElement) => {
    const before = element.getVideoPlaybackQuality().totalVideoFrames;
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    return element.getVideoPlaybackQuality().totalVideoFrames - before;
  });

/** Shares the virtual display from `page`, and waits until the server marks it LIVE. */
export async function share(page: Page, app: ElectronApplication): Promise<void> {
  const picker = nextPicker(app);
  await voicePanel(page).getByRole('button', { name: 'Share your screen' }).click();
  await shareFirstScreen(await picker);
  await expect(voicePanel(page)).toContainText('You are sharing your screen', {
    timeout: MEDIA_TIMEOUT,
  });
}
