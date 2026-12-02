// Icons for voice, all Lucide: a speaker, the microphone and headphones with their
// crossed-out forms, leaving a call, a screen to share or stop sharing, the camera, and
// the streams' and the share picker's controls.

import {
  AppWindow,
  HeadphoneOff,
  Headphones,
  LayoutGrid,
  LoaderCircle,
  Maximize,
  Mic,
  MicOff,
  Minimize,
  Monitor,
  MonitorX,
  PanelTop,
  PhoneOff,
  ScreenShare,
  ScreenShareOff,
  SignalHigh,
  SlidersHorizontal,
  Video,
  VideoOff,
  Volume2,
  VolumeX,
} from 'lucide-react';

import { Icon } from './icons';

/** A speaker: a voice channel. */
export function SpeakerIcon() {
  return <Icon icon={Volume2} />;
}

export function MicrophoneIcon() {
  return <Icon icon={Mic} />;
}

export function MicrophoneOffIcon() {
  return <Icon icon={MicOff} />;
}

export function HeadphonesIcon() {
  return <Icon icon={Headphones} />;
}

export function HeadphonesOffIcon() {
  return <Icon icon={HeadphoneOff} />;
}

/** A handset, crossed out: leaving voice. */
export function LeaveIcon() {
  return <Icon icon={PhoneOff} />;
}

/** A screen with an arrow out of it: share it. */
export function ScreenShareIcon() {
  return <Icon icon={ScreenShare} />;
}

/** A circle drawn three quarters round, which turns: something is under way. */
export function WorkingIcon() {
  return <Icon icon={LoaderCircle} className="icon--working" />;
}

/** A screen with a cross on it: the share did not start. */
export function ShareFailedIcon() {
  return <Icon icon={MonitorX} />;
}

/** A screen, crossed out: stop sharing it. */
export function ScreenShareOffIcon() {
  return <Icon icon={ScreenShareOff} />;
}

/** A video camera: turn it on, or someone's camera is on. */
export function CameraIcon() {
  return <Icon icon={Video} />;
}

/** A video camera, crossed out: turn it off. */
export function CameraOffIcon() {
  return <Icon icon={VideoOff} />;
}

/** A speaker, crossed out: a stream's sound muted, or a stream without sound. */
export function SpeakerOffIcon() {
  return <Icon icon={VolumeX} />;
}

/** Four corners pointing out: full screen. */
export function FullscreenIcon() {
  return <Icon icon={Maximize} />;
}

/** Four corners pointing in: leave full screen. */
export function ExitFullscreenIcon() {
  return <Icon icon={Minimize} />;
}

/** One large pane over smaller ones: focus on one stream. */
export function FocusIcon() {
  return <Icon icon={PanelTop} />;
}

/** Four panes: every stream as a tile again. */
export function GridIcon() {
  return <Icon icon={LayoutGrid} />;
}

/** Rising bars: a connection's quality. */
export function SignalIcon() {
  return <Icon icon={SignalHigh} />;
}

/** Two sliders: the voice settings. */
export function SlidersIcon() {
  return <Icon icon={SlidersHorizontal} />;
}

/** A window with its title bar: an application's window to share. */
export function WindowIcon() {
  return <Icon icon={AppWindow} />;
}

/** A monitor on its stand: a whole screen to share. */
export function MonitorIcon() {
  return <Icon icon={Monitor} />;
}
