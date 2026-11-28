// Line icons for voice, on the grid of icons.tsx: a speaker for voice channels, the
// microphone and headphones with their crossed-out forms, leaving a call, and a screen to
// share or watch.

import { Icon } from './icons';

/** A speaker: a voice channel. */
export function SpeakerIcon() {
  return (
    <Icon>
      <path d="M2.5 6h2.5l3.5-3v10L5 10H2.5zM11 5.5a3.5 3.5 0 0 1 0 5M12.8 3.5a6 6 0 0 1 0 9" />
    </Icon>
  );
}

export function MicrophoneIcon() {
  return (
    <Icon>
      <path d="M8 2a2 2 0 0 1 2 2v4a2 2 0 0 1-4 0V4a2 2 0 0 1 2-2zM4 7.5a4 4 0 0 0 8 0M8 11.5V14" />
    </Icon>
  );
}

export function MicrophoneOffIcon() {
  return (
    <Icon>
      <path d="M10 6.5V4a2 2 0 0 0-3.7-1M6 6v2a2 2 0 0 0 3.2 1.6M4 7.5a4 4 0 0 0 6.6 3M12 7.5a4 4 0 0 1-.3 1.5M8 11.5V14M2 2l12 12" />
    </Icon>
  );
}

export function HeadphonesIcon() {
  return (
    <Icon>
      <path d="M2.5 11V8a5.5 5.5 0 0 1 11 0v3M2.5 10h2v4h-2zM11.5 10h2v4h-2z" />
    </Icon>
  );
}

export function HeadphonesOffIcon() {
  return (
    <Icon>
      <path d="M2.5 11V8a5.5 5.5 0 0 1 8.7-4.5M13.5 8v3M2.5 10h2v4h-2zM11.5 10h2v4h-2zM2 2l12 12" />
    </Icon>
  );
}

/** A handset put down: leaving voice. */
export function LeaveIcon() {
  return (
    <Icon>
      <path d="M2 9.5c3.5-3 8.5-3 12 0l-1.5 2-2.5-1V9a7 7 0 0 0-4 0v1.5l-2.5 1z" />
    </Icon>
  );
}

/** A screen with an arrow out of it: share it. */
export function ScreenShareIcon() {
  return (
    <Icon>
      <path d="M2 3.5h12v8H2zM5.5 14h5M8 11.5V14M8 9.5V5.5M6 7.5l2-2 2 2" />
    </Icon>
  );
}

/** A screen, crossed out: stop sharing it. */
export function ScreenShareOffIcon() {
  return (
    <Icon>
      <path d="M2 3.5h12v8H2zM5.5 14h5M8 11.5V14M6 5.5l4 4M10 5.5l-4 4" />
    </Icon>
  );
}

/** An eye: watch someone's screen. */
export function WatchIcon() {
  return (
    <Icon>
      <path d="M1.5 8s2.5-4.5 6.5-4.5 6.5 4.5 6.5 4.5-2.5 4.5-6.5 4.5S1.5 8 1.5 8z" />
      <circle cx="8" cy="8" r="2" />
    </Icon>
  );
}

/** A video camera: turn it on, or someone's camera is on. */
export function CameraIcon() {
  return (
    <Icon>
      <path d="M1.5 4.5h9v7h-9zM10.5 7l4-2.5v7l-4-2.5" />
    </Icon>
  );
}

/** A video camera, crossed out: turn it off. */
export function CameraOffIcon() {
  return (
    <Icon>
      <path d="M1.5 4.5h9v7h-9zM10.5 7l4-2.5v7l-4-2.5M1.5 2l13 12" />
    </Icon>
  );
}
