// The stage's controls: one volume and mute for the screen's sound and the member's
// microphone, full screen, and picture in picture where the browser has them. Browsers
// differ: an iPhone has no element full screen but can show the video full screen, and
// Safari's picture in picture predates the standard API.

import type { Strings } from '../i18n';
import type { Elements } from './elements';

/** What the controls change. */
export interface Playback {
  setVolume(volume: number): void;
  setMuted(muted: boolean): void;
  startSound(): Promise<void>;
}

/** Safari's own video API, where it lacks the standard one. */
interface SafariVideo {
  webkitEnterFullscreen?: () => void;
  webkitSupportsPresentationMode?: (mode: string) => boolean;
  webkitSetPresentationMode?: (mode: string) => void;
  webkitPresentationMode?: string;
}

const video = (elements: Elements) => elements.video as HTMLVideoElement & SafariVideo;

/** Whether the stage itself can go full screen, or else only the video (iPhone). */
export function fullscreenKind(elements: Elements): 'stage' | 'video' | undefined {
  if (elements.stage.ownerDocument.fullscreenEnabled && 'requestFullscreen' in elements.stage) {
    return 'stage';
  }
  return typeof video(elements).webkitEnterFullscreen === 'function' ? 'video' : undefined;
}

/** Which picture-in-picture API the browser has, if any. */
export function pictureInPictureKind(elements: Elements): 'standard' | 'safari' | undefined {
  const document = elements.video.ownerDocument;
  if (document.pictureInPictureEnabled && 'requestPictureInPicture' in elements.video) {
    return 'standard';
  }
  const safari = video(elements);
  return safari.webkitSupportsPresentationMode?.('picture-in-picture') ? 'safari' : undefined;
}

// A refused request (no gesture, a policy, the video not playing yet) leaves things as they
// were; the button stays and the guest can press it again.
const ignore = () => undefined;

function toggleFullscreen(elements: Elements, kind: 'stage' | 'video'): void {
  const document = elements.stage.ownerDocument;
  if (kind === 'video') {
    video(elements).webkitEnterFullscreen?.();
  } else if (document.fullscreenElement) {
    document.exitFullscreen().catch(ignore);
  } else {
    elements.stage.requestFullscreen().catch(ignore);
  }
}

function togglePictureInPicture(elements: Elements, kind: 'standard' | 'safari'): void {
  const document = elements.video.ownerDocument;
  if (kind === 'safari') {
    const safari = video(elements);
    const inline = safari.webkitPresentationMode !== 'picture-in-picture';
    safari.webkitSetPresentationMode?.(inline ? 'picture-in-picture' : 'inline');
  } else if (document.pictureInPictureElement) {
    document.exitPictureInPicture().catch(ignore);
  } else {
    elements.video.requestPictureInPicture().catch(ignore);
  }
}

/** Shows mute's and full screen's state on their buttons, in words and `aria-pressed`. */
function label(elements: Elements, strings: Strings, muted: boolean): void {
  const { controls } = strings;
  elements.mute.setAttribute('aria-pressed', String(muted));
  elements.muteLabel.textContent = controls.mute;
  elements.mute.title = muted ? controls.unmute : controls.mute;
  const full = elements.stage.ownerDocument.fullscreenElement === elements.stage;
  elements.fullscreenLabel.textContent = full ? controls.exitFullscreen : controls.fullscreen;
  elements.fullscreen.title = elements.fullscreenLabel.textContent;
}

/** Wires the controls to `playback`. */
export function bindPlayer(elements: Elements, strings: Strings, playback: Playback): void {
  let muted = false;
  const fullscreen = fullscreenKind(elements);
  const pictureInPicture = pictureInPictureKind(elements);
  elements.fullscreen.hidden = fullscreen === undefined;
  elements.pictureInPicture.hidden = pictureInPicture === undefined;
  label(elements, strings, muted);
  elements.mute.addEventListener('click', () => {
    muted = !muted;
    playback.setMuted(muted);
    label(elements, strings, muted);
  });
  elements.volume.addEventListener('input', () => {
    playback.setVolume(Number(elements.volume.value) / 100);
  });
  elements.sound.addEventListener('click', () => {
    playback.startSound().catch(ignore);
  });
  if (fullscreen) {
    elements.fullscreen.addEventListener('click', () => toggleFullscreen(elements, fullscreen));
    elements.stage.ownerDocument.addEventListener('fullscreenchange', () =>
      label(elements, strings, muted),
    );
  }
  if (pictureInPicture) {
    elements.pictureInPicture.addEventListener('click', () =>
      togglePictureInPicture(elements, pictureInPicture),
    );
  }
}
