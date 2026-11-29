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

/** A speaker, crossed out: a stream's sound muted, or a stream without sound. */
export function SpeakerOffIcon() {
  return (
    <Icon>
      <path d="M2.5 6h2.5l3.5-3v10L5 10H2.5zM11 6l3 4M14 6l-3 4" />
    </Icon>
  );
}

/** Four corners pointing out: full screen. */
export function FullscreenIcon() {
  return (
    <Icon>
      <path d="M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10" />
    </Icon>
  );
}

/** Four corners pointing in: leave full screen. */
export function ExitFullscreenIcon() {
  return (
    <Icon>
      <path d="M6 2.5V6H2.5M13.5 6H10V2.5M10 13.5V10h3.5M2.5 10H6v3.5" />
    </Icon>
  );
}

/** One large pane over three small ones: focus on one stream. */
export function FocusIcon() {
  return (
    <Icon>
      <path d="M2 2.5h12v7.5H2zM2 12.5h3.5M6.25 12.5h3.5M10.5 12.5H14" />
    </Icon>
  );
}

/** Four panes: every stream as a tile again. */
export function GridIcon() {
  return (
    <Icon>
      <path d="M2.5 2.5h4.5v4.5H2.5zM9 2.5h4.5v4.5H9zM2.5 9h4.5v4.5H2.5zM9 9h4.5v4.5H9z" />
    </Icon>
  );
}

/** Three rising bars: a connection's quality. */
export function SignalIcon() {
  return (
    <Icon>
      <path d="M3 13v-2.5M8 13V7M13 13V3" />
    </Icon>
  );
}

/** Two sliders: the voice settings. */
export function SlidersIcon() {
  return (
    <Icon>
      <path d="M2 5h1.75M7.25 5H14M2 11h6.75M12.25 11H14" />
      <circle cx="5.5" cy="5" r="1.75" />
      <circle cx="10.5" cy="11" r="1.75" />
    </Icon>
  );
}

/** A window with its title bar: an application's window to share. */
export function WindowIcon() {
  return (
    <Icon>
      <path d="M2 3h12v10H2zM2 6h12M4 4.5h.01M5.75 4.5h.01" />
    </Icon>
  );
}

/** A monitor on its stand: a whole screen to share. */
export function MonitorIcon() {
  return (
    <Icon>
      <path d="M2 3h12v8H2zM6 14h4M8 11v3" />
    </Icon>
  );
}
