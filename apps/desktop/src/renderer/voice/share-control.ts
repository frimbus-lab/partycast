// The screen-share part of the voice session: sharing what the person chooses in the main
// process's picker (ADR 0008), with the sound chosen there (one application's comes from
// share-sound.ts, ADR 0027), and its quality while live.
//
// The picker stays open after Go live until this reports the share live or failed
// (ADR 0036). A failure the picker shows is not shown again in the voice panel; the panel
// says why only when the picker could not: it had closed, or gave up waiting.

import type { DesktopApi, ShareAbandoned } from '../../shared/api';
import type { PickResult } from '../../shared/capture';
import type { ShareFailure, ShareSettled } from '../../shared/share-progress';
import type { Clock } from '../connection/ports';
import type { AppSoundPort } from './app-audio/app-sound';
import type { RoomEvents, ScreenShare, VoiceRoom } from './room';
import { shareFailure } from './share-failure';
import { ShareHealthControl } from './share-health-control';
import { ShareSound } from './share-sound';
import {
  MAX_SCREEN_SHARES,
  SHARE_PRESETS,
  type ShareQuality,
  type ShareView,
  shareAllowed,
} from './shares';
import type { VoiceProblem } from './voice-view';

/** What the share control reads and changes of its voice session. */
export interface ShareHost {
  /** The session's room, if any. */
  room(): VoiceRoom | undefined;
  share(): ShareView;
  setShare(change: Partial<ShareView>): void;
  /** How many others in the channel share a screen now. */
  othersSharing(): number;
  /** Shows why the share, or its sound, did not start or stopped. */
  problem(problem: VoiceProblem): void;
  /** The stats report of the share's second encode, for a watch link's guests, if any. */
  guestStats?(): Promise<Iterable<unknown> | undefined>;
}

export type CapturePort = Pick<
  DesktopApi['capture'],
  'pick' | 'settled' | 'cancel' | 'onAbandoned'
>;

/** What starting a chosen share came to: live, a failure, or dropped (stopped, or voice ended). */
type ShareOutcome = 'live' | 'dropped' | ShareFailure;

const CANCELLED: PickResult = { ok: false, reason: 'cancelled' };

export class ShareControl {
  /** Each start, stop and room change is a new attempt; a start's later steps check theirs. */
  private attempt = 0;
  /** The attempt past Go live, until it is reported: the picker waits on it. */
  private publishing: number | undefined;
  private readonly sound: ShareSound;
  private readonly health: ShareHealthControl;

  private readonly capture: CapturePort;

  /** `ports`: the main process's picker, one application's sound, and the session's clock. */
  constructor(
    private readonly host: ShareHost,
    ports: {
      readonly capture: CapturePort;
      readonly appSound: AppSoundPort;
      readonly clock?: Clock | undefined;
    },
  ) {
    this.capture = ports.capture;
    this.sound = new ShareSound(host, ports.appSound);
    this.health = new ShareHealthControl({
      room: () => host.room(),
      setHealth: (health) => host.setShare({ health }),
      clock: ports.clock,
      guestStats: () => host.guestStats?.() ?? Promise.resolve(undefined),
    });
    this.capture.onAbandoned((reason) => this.abandoned(reason));
  }

  /**
   * Asks the main process's picker what to share, and how well, then shares it; after a
   * failure the picker shows, shares what the person chooses next, if anything.
   */
  async start(): Promise<void> {
    const room = this.host.room();
    const { allowed, audioAllowed, state } = this.host.share();
    if (!room || !allowed || state !== 'off') {
      return;
    }
    const attempt = ++this.attempt;
    this.host.setShare({ state: 'starting' });
    let picked = await this.pick(audioAllowed);
    while (attempt === this.attempt) {
      if (!picked.ok) {
        this.notPicked(picked.reason);
        return;
      }
      const outcome = await this.startShare(room, attempt, picked);
      if (outcome === 'live' || outcome === 'dropped') {
        return;
      }
      picked = await this.failed(outcome);
    }
  }

  /** Stops the share, or the start in progress, closing its picker. */
  async stop(): Promise<void> {
    const room = this.host.room();
    this.abandon();
    this.off();
    await room
      ?.setScreenShare(undefined)
      .catch((error: unknown) => console.error('Could not stop sharing', error));
  }

  /**
   * Drops a start in progress, and stops watching a live share's health: the share
   * stopped, or voice ended. Its picker closes, or, when `voiceLost` took a share past
   * Go live with it, says so.
   */
  abandon(voiceLost = false): void {
    const publishing = this.publishing !== undefined;
    this.health.stop();
    this.attempt += 1;
    this.publishing = undefined;
    if (this.host.share().state !== 'starting') {
      return;
    }
    if (voiceLost && publishing) {
      void this.report({ ok: false, reason: 'disconnected' });
      return;
    }
    this.capture.cancel().catch((error: unknown) => {
      console.error('Could not close the share picker', error);
    });
  }

  /** Changes the quality, and the live share's bitrate. */
  setQuality(quality: ShareQuality): void {
    this.host.setShare({ quality });
    if (this.host.share().state === 'on') {
      this.host
        .room()
        ?.setShareBitrate(SHARE_PRESETS[quality].bitrate)
        .catch((error: unknown) => console.error('Could not change the share quality', error));
    }
  }

  /** What LiveKit reports, for the room's events: the view follows the share as it is. */
  readonly events: Pick<RoomEvents, 'sharing' | 'sources'> = {
    sharing: (sharing) => (sharing ? this.on() : this.off()),
    sources: (sources) => this.host.setShare(shareAllowed({ sources: [...sources] })),
  };

  /** The share is live: how it goes is watched until it stops. */
  private on(): void {
    this.host.setShare({ state: 'on' });
    this.health.start();
  }

  private off(): void {
    this.sound.stop();
    this.health.stop();
    this.host.setShare({ state: 'off', audio: 'none', app: undefined });
  }

  private notPicked(reason: Extract<PickResult, { ok: false }>['reason']): void {
    this.off();
    if (reason === 'unavailable') {
      this.host.problem('nothingToShare');
    }
  }

  private async pick(audio: boolean): Promise<PickResult> {
    try {
      return await this.capture.pick({ audio });
    } catch (error) {
      console.error('Could not open the share picker', error);
      return CANCELLED;
    }
  }

  /** Shares the choice, reports it live, then starts one application's sound if chosen. */
  private async startShare(
    room: VoiceRoom,
    attempt: number,
    picked: Extract<PickResult, { ok: true }>,
  ): Promise<ShareOutcome> {
    this.host.setShare({ quality: picked.quality });
    this.publishing = attempt;
    const share = { audio: picked.audio === 'system', preset: SHARE_PRESETS[picked.quality] };
    const outcome = await this.publish(room, attempt, share);
    if (outcome === 'live') {
      this.publishing = undefined;
      void this.report({ ok: true });
      if (picked.audio === 'app') {
        await this.sound.start(room, picked.app ?? '', () => attempt === this.attempt);
      }
    }
    return outcome;
  }

  /**
   * Publishes the choice, unless four others share already; one whose attempt was
   * dropped meanwhile is taken down again.
   */
  private async publish(room: VoiceRoom, attempt: number, share: ScreenShare) {
    if (this.host.othersSharing() >= MAX_SCREEN_SHARES) {
      return 'full';
    }
    try {
      await room.setScreenShare(share);
    } catch (error) {
      console.error('Could not share the screen', error);
      return attempt === this.attempt ? shareFailure(error, this.host.share().allowed) : 'dropped';
    }
    if (attempt !== this.attempt) {
      await room
        .setScreenShare(undefined)
        .catch((error: unknown) => console.error('Could not stop sharing', error));
      return 'dropped';
    }
    this.host.setShare({ audio: share.audio ? 'system' : 'none' });
    this.on();
    return 'live';
  }

  /**
   * Tells the picker the share failed; resolves with what the person chose next there.
   * When the picker was no longer waiting, the voice panel says why instead.
   */
  private async failed(reason: ShareFailure): Promise<PickResult> {
    this.publishing = undefined;
    const next = await this.report({ ok: false, reason });
    if (next === null) {
      this.host.problem({ share: reason });
      return CANCELLED;
    }
    return next;
  }

  private async report(result: ShareSettled): Promise<PickResult | null> {
    try {
      return await this.capture.settled(result);
    } catch (error) {
      console.error('Could not tell the share picker how the share went', error);
      return null;
    }
  }

  /**
   * The main process called off the share starting: the person cancelled it in the
   * picker, or it took too long. It stops here too, leaving no capture behind.
   */
  private abandoned(reason: ShareAbandoned): void {
    if (this.publishing === undefined) {
      return;
    }
    this.attempt += 1;
    this.publishing = undefined;
    const room = this.host.room();
    this.off();
    if (reason === 'timeout') {
      this.host.problem({ share: 'timeout' });
    }
    room?.setScreenShare(undefined).catch((error: unknown) => {
      console.error('Could not stop sharing', error);
    });
  }
}
