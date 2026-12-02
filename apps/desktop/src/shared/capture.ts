// Screen sharing between the main process, the app's window and the share picker
// (ADR 0008: capture only on the person's explicit choice). The app asks to share; the
// main process shows its own picker window, and only a source chosen there may be
// captured, once, shortly after.

import { type AppAudioSupport, isShareAudio, type ShareAudio } from './app-audio';
import type { Locale } from './locale';
import type { AppearanceSettings } from './settings';
import type { PickerProgress } from './share-progress';
import type { Theme } from './themes/theme';

export type CaptureKind = 'screen' | 'window';

/** A screen or window that can be shared, as the picker shows it. */
export interface CaptureSource {
  /** Electron's `desktopCapturer` id, such as `screen:0:0` or `window:1234:0`. */
  readonly id: string;
  readonly name: string;
  readonly kind: CaptureKind;
  /** A small picture of it, as a `data:image/png` URL; empty when the system gave none. */
  readonly thumbnail: string;
  /** A window's application icon, as a `data:image/png` URL; empty for screens, or none. */
  readonly icon: string;
}

/**
 * The stream quality presets (docs/architecture.md, media policy): each sends Full HD at
 * 60 frames a second in H.264; the bitrate is what changes, and with it how much detail
 * survives fast motion and how much the sharer uploads.
 */
export type ShareQuality = 'standard' | 'high' | 'highest';

export const SHARE_QUALITIES: readonly ShareQuality[] = ['standard', 'high', 'highest'];

export const isShareQuality = (value: unknown): value is ShareQuality =>
  (SHARE_QUALITIES as readonly unknown[]).includes(value);

/** What a preset asks of the capture and the encoder. */
export interface SharePreset {
  /** Bits per second, the encoder's most. */
  readonly bitrate: number;
  readonly width: number;
  readonly height: number;
  readonly frameRate: number;
}

const fullHd = (bitrate: number): SharePreset => ({
  bitrate,
  width: 1920,
  height: 1080,
  frameRate: 60,
});

export const SHARE_PRESETS: Readonly<Record<ShareQuality, SharePreset>> = {
  standard: fullHd(8_000_000),
  high: fullHd(12_000_000),
  highest: fullHd(20_000_000),
};

/**
 * Whether the picker offers to share the computer's audio with the screen: `available`;
 * `notAllowed` when the server does not let the member share audio; `unsupported` where
 * the system cannot capture it (Electron captures system audio on Windows only).
 */
export type CaptureAudio = 'available' | 'notAllowed' | 'unsupported';

/** What the picker window shows, in the app's language and look. */
export interface PickerRequest {
  readonly locale: Locale;
  readonly theme: Theme;
  readonly appearance: AppearanceSettings;
  readonly sources: readonly CaptureSource[];
  readonly audio: CaptureAudio;
  /** Whether a window's own sound can be shared (ADR 0027). */
  readonly appAudio: AppAudioSupport;
  /** The quality chosen last time, which the picker starts at. */
  readonly quality: ShareQuality;
}

/** The source the person chose in the picker, the sound to share with it, and the quality. */
export interface PickerChoice {
  readonly sourceId: string;
  readonly audio: ShareAudio;
  readonly quality: ShareQuality;
}

/**
 * The picker window's IPC channels, answered for that window alone. Kept here, not with
 * the app's channels, so the picker's preload bundles nothing of the app's.
 */
export const PickerChannel = {
  request: 'picker:request',
  choose: 'picker:choose',
  /** After a failure, choosing again: the sources listed anew. */
  again: 'picker:again',
  /** Main to picker: how the share started from the choice goes (`PickerProgress`). */
  progress: 'picker:progress',
} as const;

/** The picker window's bridge, exposed as `window.picker`. */
export interface PickerApi {
  request(): Promise<PickerRequest>;
  /**
   * The person's choice, after which the picker shows the share starting; or `null` to
   * share nothing, or to stop the share starting, which closes the window.
   */
  choose(choice: PickerChoice | null): Promise<void>;
  /** After a failure, what to choose from now; `null` when there is nothing to choose. */
  again(): Promise<PickerRequest | null>;
  /** Calls `listener` as the share started from the choice goes. */
  onProgress(listener: (progress: PickerProgress) => void): () => void;
}

/**
 * What asking to share came to: a choice, with its sound, or none. With `app`, `app`
 * names the window whose sound the app can then open (`DesktopApi.appAudio`).
 */
export type PickResult =
  | {
      readonly ok: true;
      readonly audio: ShareAudio;
      readonly quality: ShareQuality;
      readonly app?: string;
    }
  /** `busy`: a picker is already open; `unavailable`: there is nothing to share. */
  | { readonly ok: false; readonly reason: 'cancelled' | 'busy' | 'unavailable' };

/** What the app asks for: whether the server lets the member share audio. */
export interface PickOptions {
  readonly audio: boolean;
}

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export function isPickerChoice(value: unknown): value is PickerChoice {
  return (
    isRecord(value) &&
    typeof value.sourceId === 'string' &&
    value.sourceId.length <= 256 &&
    isShareAudio(value.audio) &&
    isShareQuality(value.quality)
  );
}

export function isPickOptions(value: unknown): value is PickOptions {
  return isRecord(value) && typeof value.audio === 'boolean';
}

/**
 * The sounds a source can be shared with, the picker's default first: a window's own
 * sound where it can be captured, the system's where it can, and none, always.
 */
export function soundsFor(
  kind: CaptureKind,
  request: Pick<PickerRequest, 'audio' | 'appAudio'>,
): ShareAudio[] {
  return [
    ...(kind === 'window' && request.appAudio === 'available' ? (['app'] as const) : []),
    ...(request.audio === 'available' ? (['system'] as const) : []),
    'none',
  ];
}
