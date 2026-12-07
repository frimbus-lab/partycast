import { describe, expect, it, vi } from 'vitest';

import { STRINGS } from '../i18n';
import { loadPage } from '../test-support/page';
import { findElements } from './elements';
import { bindPlayer, fullscreenKind, type Playback, pictureInPictureKind } from './player';

const strings = STRINGS.en;

function playback() {
  return {
    setVolume: vi.fn<Playback['setVolume']>(),
    setMuted: vi.fn<Playback['setMuted']>(),
    startSound: vi.fn<Playback['startSound']>(() => Promise.resolve()),
  };
}

/** Gives `target` a property jsdom lacks. */
function define(target: object, property: string, value: unknown) {
  Object.defineProperty(target, property, { configurable: true, writable: true, value });
}

/** Sets what the browser offers: jsdom has neither full screen nor picture in picture. */
function offer(features: { fullscreen?: boolean; pictureInPicture?: boolean }) {
  define(document, 'fullscreenEnabled', features.fullscreen ?? false);
  define(document, 'fullscreenElement', null);
  define(document, 'pictureInPictureEnabled', features.pictureInPicture ?? false);
  define(document, 'pictureInPictureElement', null);
}

function player(features: { fullscreen?: boolean; pictureInPicture?: boolean } = {}) {
  loadPage();
  offer(features);
  const elements = findElements(document);
  if (features.fullscreen) {
    define(
      elements.stage,
      'requestFullscreen',
      vi.fn(() => Promise.reject(new Error('no gesture'))),
    );
  }
  const controls = playback();
  bindPlayer(elements, strings, controls);
  return { elements, controls };
}

describe('the sound controls', () => {
  it('mute and unmute, saying which in aria-pressed', () => {
    const { elements, controls } = player();
    expect(elements.mute.getAttribute('aria-pressed')).toBe('false');
    expect(elements.muteLabel.textContent).toBe(strings.controls.mute);
    elements.mute.click();
    expect(controls.setMuted).toHaveBeenLastCalledWith(true);
    expect(elements.mute.getAttribute('aria-pressed')).toBe('true');
    expect(elements.mute.title).toBe(strings.controls.unmute);
    elements.mute.click();
    expect(controls.setMuted).toHaveBeenLastCalledWith(false);
    expect(elements.mute.title).toBe(strings.controls.mute);
  });

  it('set one volume for everything, from the slider', () => {
    const { elements, controls } = player();
    elements.volume.value = '35';
    elements.volume.dispatchEvent(new Event('input'));
    expect(controls.setVolume).toHaveBeenLastCalledWith(0.35);
  });

  it('turn the sound on when the browser held it back', async () => {
    const { elements, controls } = player();
    controls.startSound.mockRejectedValueOnce(new Error('not allowed'));
    elements.sound.click();
    await Promise.resolve();
    expect(controls.startSound).toHaveBeenCalledTimes(1);
  });
});

describe('full screen', () => {
  it('is not offered where the browser has none', () => {
    const { elements } = player();
    expect(elements.fullscreen.hidden).toBe(true);
    expect(fullscreenKind(elements)).toBeUndefined();
  });

  it('shows the stage full screen, and leaves it', () => {
    const { elements } = player({ fullscreen: true });
    expect(elements.fullscreen.hidden).toBe(false);
    expect(elements.fullscreenLabel.textContent).toBe(strings.controls.fullscreen);
    elements.fullscreen.click();
    expect(elements.stage.requestFullscreen).toHaveBeenCalledTimes(1);

    define(document, 'fullscreenElement', elements.stage);
    document.dispatchEvent(new Event('fullscreenchange'));
    expect(elements.fullscreenLabel.textContent).toBe(strings.controls.exitFullscreen);
    const exit = vi.fn(() => Promise.resolve());
    define(document, 'exitFullscreen', exit);
    elements.fullscreen.click();
    expect(exit).toHaveBeenCalledTimes(1);
  });

  it('shows the video full screen on an iPhone', () => {
    loadPage();
    offer({});
    const elements = findElements(document);
    const enter = vi.fn();
    define(elements.video, 'webkitEnterFullscreen', enter);
    bindPlayer(elements, strings, playback());
    expect(fullscreenKind(elements)).toBe('video');
    elements.fullscreen.click();
    expect(enter).toHaveBeenCalledTimes(1);
  });
});

describe('picture in picture', () => {
  it('is not offered where the browser has none', () => {
    const { elements } = player();
    expect(elements.pictureInPicture.hidden).toBe(true);
    expect(pictureInPictureKind(elements)).toBeUndefined();
  });

  it('uses the standard API, and leaves picture in picture', () => {
    loadPage();
    offer({ pictureInPicture: true });
    const elements = findElements(document);
    const request = vi.fn(() => Promise.reject(new Error('not playing')));
    define(elements.video, 'requestPictureInPicture', request);
    bindPlayer(elements, strings, playback());
    expect(elements.pictureInPicture.hidden).toBe(false);
    elements.pictureInPicture.click();
    expect(request).toHaveBeenCalledTimes(1);

    define(document, 'pictureInPictureElement', elements.video);
    const exit = vi.fn(() => Promise.resolve());
    define(document, 'exitPictureInPicture', exit);
    elements.pictureInPicture.click();
    expect(exit).toHaveBeenCalledTimes(1);
  });

  it('uses Safari’s presentation mode where it lacks the standard API', () => {
    loadPage();
    offer({});
    const elements = findElements(document);
    const modes: string[] = [];
    Object.assign(elements.video, {
      webkitSupportsPresentationMode: (mode: string) => mode === 'picture-in-picture',
      webkitSetPresentationMode: (mode: string) => {
        modes.push(mode);
        Object.assign(elements.video, { webkitPresentationMode: mode });
      },
    });
    bindPlayer(elements, strings, playback());
    expect(pictureInPictureKind(elements)).toBe('safari');
    elements.pictureInPicture.click();
    elements.pictureInPicture.click();
    expect(modes).toEqual(['picture-in-picture', 'inline']);
  });
});
