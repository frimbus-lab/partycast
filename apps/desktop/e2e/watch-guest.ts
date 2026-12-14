// A browser guest, for the watch link specs: a plain Chromium page, not the app, that
// opens the watch link itself, the real watch page the server serves at
// `<origin>/watch#<code>` (apps/watch), and presses Watch, as a person does.
// The page plays the stream's sound through its audio context; the guest listens to what
// it plays there, to tell sound from silence.

import { type Browser, chromium, expect, type Page } from '@playwright/test';

/** A browser for guests, as a person opens a link in. */
export function guestBrowser(): Promise<Browser> {
  return chromium.launch();
}

declare global {
  interface Window {
    /** The loudest sample the page has played since the last reading, 0 to 1. */
    guestPeak?: () => number;
    /** How many streams of sound the page plays. */
    guestSounds?: () => number;
  }
}

/** Runs in the page before its own scripts: listens to every stream of sound it plays. */
function listen(): void {
  const analysers: AnalyserNode[] = [];
  let loudest = 0;
  const original = AudioContext.prototype.createMediaStreamSource;
  AudioContext.prototype.createMediaStreamSource = function (stream) {
    const source = original.call(this, stream);
    const analyser = this.createAnalyser();
    source.connect(analyser);
    analysers.push(analyser);
    return source;
  };
  window.setInterval(() => {
    for (const analyser of analysers) {
      const samples = new Float32Array(analyser.fftSize);
      analyser.getFloatTimeDomainData(samples);
      loudest = Math.max(loudest, ...samples.map(Math.abs));
    }
  }, 20);
  window.guestPeak = () => {
    const heard = loudest;
    loudest = 0;
    return heard;
  };
  window.guestSounds = () => analysers.length;
}

/** Opens `link` in a new page of `browser`, and watches. */
export async function openGuest(browser: Browser, link: string): Promise<Page> {
  const page = await browser.newPage();
  await page.addInitScript(listen);
  await page.goto(link);
  await page.getByRole('button', { name: 'Watch' }).click();
  return page;
}

/**
 * The guest leaves as a person closing the tab does: the page's `pagehide` leaves the room
 * at once. Playwright's `close` alone skips it, and LiveKit would notice only when the
 * connection times out.
 */
export async function leaveGuest(page: Page): Promise<void> {
  await page.goto('about:blank');
  await page.close();
}

/** How many watch, as the page shows it. */
export const guestCount = (page: Page) => page.locator('#viewers-text');

/** The page's visible heading: the stream's title, or what became of it. */
export const guestHeading = (page: Page) =>
  page.getByRole('heading', { level: 1 }).filter({ visible: true });

/** The page's video: how far it has played, and its size. */
export function guestVideo(page: Page) {
  return page.locator('video').evaluate((video: HTMLVideoElement) => ({
    time: video.currentTime,
    width: video.videoWidth,
    height: video.videoHeight,
  }));
}

/** How many streams of sound the page plays. */
export const sounds = (page: Page) => page.evaluate(() => window.guestSounds?.() ?? 0);

const peak = (page: Page) => page.evaluate(() => window.guestPeak?.() ?? 0);

/** The page plays a sound louder than silence. */
export const expectSound = (page: Page, timeout: number) =>
  expect.poll(() => peak(page), { timeout }).toBeGreaterThan(0.01);

/** The page plays nothing but silence, for a whole reading. */
export const expectSilence = (page: Page, timeout: number) =>
  expect.poll(() => peak(page), { timeout }).toBeLessThan(0.001);
