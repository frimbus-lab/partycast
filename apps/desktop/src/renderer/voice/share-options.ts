// What a screen share asks of the capture and the encoder (docs/architecture.md, media
// policy): the preset's size and frame rate as the most to capture, motion content, and
// H.264 in one layer at the preset's bitrate, frame rate kept over resolution.
//
// A source that is not 16:9 keeps its shape. LiveKit turns `resolution` into `ideal`
// width and height, with no aspect ratio and nothing exact, and Chromium then scales the
// screen or window down to fit within that box in its own shape, never stretching or
// cropping it (share-shape.spec.ts captures ultrawide, 16:10 and portrait screens). The
// one encoding has no `scaleResolutionDownBy`, so the frames are sent at that size; under
// strain WebRTC lowers the resolution, keeping the shape.

import type { ScreenShareCaptureOptions, TrackPublishOptions } from 'livekit-client';

import type { SharePreset } from '../../shared/capture';
import type { ScreenShare } from './room';

export function captureOptions({ audio, preset }: ScreenShare): ScreenShareCaptureOptions {
  const { width, height, frameRate } = preset;
  return {
    audio,
    systemAudio: audio ? 'include' : 'exclude',
    resolution: { width, height, frameRate },
    contentHint: 'motion',
    selfBrowserSurface: 'exclude',
    surfaceSwitching: 'exclude',
  };
}

export function publishOptions({ bitrate, frameRate }: SharePreset): TrackPublishOptions {
  return {
    videoCodec: 'h264',
    backupCodec: false,
    simulcast: false,
    screenShareEncoding: { maxBitrate: bitrate, maxFramerate: frameRate },
    degradationPreference: 'maintain-framerate',
  };
}
