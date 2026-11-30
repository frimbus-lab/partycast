// The one voice session of the app (docs/architecture.md): joining a voice channel with a
// token from its server, the microphone and speakers chosen in the settings, mute, deafen
// and push-to-talk, everyone's volume, and who is speaking. Joining another channel, on
// any server, leaves the current one. Views read it through `useSyncExternalStore`.

import type { ServerFailure } from '../../shared/servers';
import { Listeners } from '../app/listeners';
import type { VoiceSwitches } from '../connection/standing';
import { CameraControl, cameraAllowed, NO_CAMERA } from './camera-control';
import { cameraDevice, roomDevices } from './devices';
import { memberIds } from './identities';
import type { RoomDevices, RoomEnd, RoomEvents, RoomState, VoiceRoom, VoiceStats } from './room';
import { ShareControl } from './share-control';
import { NO_SHARE, type ShareQuality, shareAllowed } from './shares';
import { mayPublish } from './sources';
import type { VideoKind } from './videos';
import {
  IDLE,
  microphoneOpen,
  type VoiceDeps,
  type VoiceProblem,
  type VoiceServer,
  type VoiceView,
} from './voice-view';
import { applyGains, gainsOn } from './volumes';
import { WatchControl } from './watch-control';

export type {
  VoiceDeps,
  VoicePhase,
  VoiceProblem,
  VoiceServer,
  VoiceSettingsSource,
  VoiceView,
} from './voice-view';

export class VoiceSession {
  private view: VoiceView = IDLE;
  private readonly listeners = new Listeners();
  private server: VoiceServer | undefined;
  private room: VoiceRoom | undefined;
  private devices: RoomDevices | undefined;
  private gains = new Set<string>();
  private microphone: Promise<void> = Promise.resolve();
  /** Each join and leave starts a new generation; later answers for an older one are dropped. */
  private generation = 0;
  private readonly shares: ShareControl;
  private readonly camera: CameraControl;
  /** Others' screen shares and cameras, and those the member watches. */
  readonly videos: WatchControl;

  constructor(private readonly deps: VoiceDeps) {
    const room = () => this.room;
    const problem = (problem: VoiceProblem) => this.set({ problem });
    this.shares = new ShareControl(
      {
        room,
        share: () => this.view.share,
        setShare: (change) => this.set({ share: { ...this.view.share, ...change } }),
        problem,
      },
      deps.capture,
    );
    this.camera = new CameraControl({
      room,
      camera: () => this.view.camera,
      setCamera: (change) => this.set({ camera: { ...this.view.camera, ...change } }),
      problem,
      opened: () => void this.followDevices(),
    });
    this.videos = new WatchControl({
      room,
      watch: () => this.view.watch,
      setWatch: (watch) => this.set({ watch }),
      reconnecting: () => this.view.phase === 'reconnecting',
    });
    deps.settings.subscribe(() => this.settingsChanged());
    deps.media.onChange(() => void this.followDevices());
  }

  readonly getView = (): VoiceView => this.view;

  readonly subscribe = this.listeners.add;

  /** Whether the member is in, or joining, voice at `origin`, in `channelId` if given. */
  isIn(origin: string, channelId?: number): boolean {
    const { channel } = this.view;
    return (
      channel?.origin === origin && (channelId === undefined || channel.channelId === channelId)
    );
  }

  /** Joins a voice channel, leaving the current one first. */
  async join(server: VoiceServer, channelId: number): Promise<void> {
    if (this.isIn(server.server.origin, channelId)) {
      return;
    }
    const generation = ++this.generation;
    const leaving = this.teardown();
    this.server = server;
    this.set({ phase: 'joining', channel: { origin: server.server.origin, channelId } });
    await leaving;
    const token = await server.voiceToken(channelId);
    if (generation !== this.generation) {
      return;
    }
    if (!token.ok) {
      const { ok: _, ...failure } = token;
      this.refused(server, failure);
      return;
    }
    this.set({
      listenOnly: !mayPublish(token.value, 'microphone'),
      share: { ...this.view.share, ...shareAllowed(token.value) },
      camera: { ...NO_CAMERA, allowed: cameraAllowed(token.value) },
    });
    await this.connect(server, token.value.token, generation);
  }

  /** Leaves voice; the switches are kept for the next channel. */
  async leave(): Promise<void> {
    this.generation += 1;
    await this.teardown();
  }

  /** Ends the current session, if any, without starting a new generation. */
  private async teardown(): Promise<void> {
    await disconnect(this.finish(undefined));
  }

  /**
   * How every session ends, left, refused, unreachable or ended by LiveKit: forgets the
   * room and the server, stops reporting the switches, and goes back to idle, keeping the
   * switches, with `problem` to show if there is one. Returns the room, to disconnect.
   */
  private finish(problem: VoiceProblem | undefined): VoiceRoom | undefined {
    this.shares.abandon();
    this.camera.abandon();
    const { room, server, view } = this;
    this.room = undefined;
    this.server = undefined;
    this.devices = undefined;
    server?.setVoice(undefined);
    const { selfMute, selfDeaf } = view;
    const share = { ...NO_SHARE, quality: view.share.quality };
    this.view = { ...IDLE, selfMute, selfDeaf, problem, share };
    this.listeners.emit();
    return room;
  }

  setMute(selfMute: boolean): void {
    this.switch({ selfMute, ...(selfMute ? {} : { selfDeaf: false }) });
  }

  /** Deafening also mutes, as voice.md §3 asks; undeafening restores the microphone. */
  setDeaf(selfDeaf: boolean): void {
    this.switch({ selfDeaf });
  }

  /** The push-to-talk key went down or up. */
  talk(talking: boolean): void {
    if (talking !== this.view.talking) {
      this.set({ talking });
      this.applyMicrophone();
    }
  }

  dismiss(): void {
    this.set({ problem: undefined });
  }

  /** Asks what to share in the main process's picker, and shares it, once connected. */
  share(): Promise<void> {
    return this.view.phase === 'connected' ? this.shares.start() : Promise.resolve();
  }

  stopSharing(): Promise<void> {
    return this.shares.stop();
  }

  /** The share's quality preset, kept for later shares, applied at once to a live one. */
  setShareQuality(quality: ShareQuality): void {
    this.shares.setQuality(quality);
  }

  /** Turns the camera on with the one the settings choose, once connected. */
  async cameraOn(): Promise<void> {
    const { generation } = this;
    const listed = (await this.listDevices()) ?? [];
    if (generation === this.generation && this.view.phase === 'connected') {
      await this.camera.start(cameraDevice(this.deps.settings.get(), listed));
    }
  }

  cameraOff(): Promise<void> {
    return this.camera.stop();
  }

  /** Shows the member's own camera or screen share in `video`; returns how to stop. */
  preview(kind: VideoKind, video: HTMLVideoElement): () => void {
    const room = this.room;
    const stop = kind === 'camera' ? room?.previewCamera(video) : room?.previewShare(video);
    return stop ?? (() => undefined);
  }

  /** The voice statistics, while connected. */
  stats(): Promise<VoiceStats | undefined> {
    return this.room ? this.room.stats() : Promise.resolve(undefined);
  }

  /**
   * Connects a room for this join, unless a leave or another join overtook it. One that
   * overtakes it while the room connects disconnects the room: by then it is `this.room`.
   */
  private async connect(server: VoiceServer, token: string, generation: number): Promise<void> {
    const listed = (await this.listDevices()) ?? [];
    if (generation !== this.generation) {
      return;
    }
    const devices = roomDevices(this.deps.settings.get(), listed);
    const room = this.deps.createRoom(this.roomEvents(generation), devices);
    this.room = room;
    this.devices = devices;
    try {
      await room.connect(server.mediaUrl, token);
    } catch (error) {
      console.error('Could not connect to voice', error);
      if (generation === this.generation) {
        await disconnect(this.finish('media_unreachable'));
      }
      return;
    }
    if (generation === this.generation) {
      this.joined(server, room);
    }
  }

  private joined(server: VoiceServer, room: VoiceRoom): void {
    this.gains = new Set();
    this.applyGains();
    room.setDeafened(this.view.selfDeaf);
    this.set({ phase: 'connected' });
    server.setVoice(this.switches());
    this.applyMicrophone();
  }

  private refused(server: VoiceServer, failure: ServerFailure): void {
    this.finish({ refused: failure });
    if (failure.reason === 'feature_disabled') {
      server.voiceWithdrawn();
    }
  }

  private roomEvents(generation: number): RoomEvents {
    const current = () => generation === this.generation;
    return {
      state: (state, end) => current() && this.stateChanged(state, end),
      speakers: (identities) => current() && this.set({ speaking: memberIds(identities) }),
      quality: (quality) => current() && this.set({ quality }),
      sharing: (sharing) => current() && this.shares.events.sharing(sharing),
      shares: (identities) => current() && this.videos.events.shares(identities),
      audible: (identities) => current() && this.videos.events.audible(identities),
      cameraLost: () => current() && this.camera.events.cameraLost(),
      cameras: (identities) => current() && this.videos.events.cameras(identities),
      sources: (sources) => {
        if (current()) {
          this.shares.events.sources(sources);
          this.camera.events.sources(sources);
        }
      },
    };
  }

  /**
   * Follows the room: a resume or reconnect shows as reconnecting; a reconnect, which
   * starts over, also turns the camera off until the member turns it on again. Videos
   * watched are kept through it, and settled once connected again.
   */
  private stateChanged(state: RoomState, end: RoomEnd | undefined): void {
    if (state === 'disconnected') {
      // A camera still opening when the room ends is stopped, not left to open.
      void this.finish(end)
        ?.setCamera(undefined)
        .catch((error: unknown) => {
          console.error('Could not turn off the camera', error);
        });
      return;
    }
    if (state !== 'connecting' && this.view.phase !== 'joining') {
      this.set({ phase: state === 'resuming' ? 'reconnecting' : state });
    }
    if (state === 'reconnecting') {
      void this.camera.stop('cameraPaused');
    }
    if (state === 'connected') {
      this.videos.settled();
    }
  }

  private switch(change: Partial<Pick<VoiceView, 'selfMute' | 'selfDeaf'>>): void {
    this.set(change);
    this.room?.setDeafened(this.view.selfDeaf);
    if (this.view.phase !== 'idle') {
      this.server?.setVoice(this.switches());
    }
    this.applyMicrophone();
  }

  /** What the server is told: deafened members, and those who only listen, are muted too. */
  private switches(): VoiceSwitches {
    const { selfMute, selfDeaf, listenOnly } = this.view;
    return { selfMute: selfMute || selfDeaf || listenOnly, selfDeaf };
  }

  /** Whether the microphone should be open now. */
  private wantsMicrophone(): boolean {
    return microphoneOpen(this.view, this.deps.settings.get().voice.inputMode);
  }

  /** Opens or closes the microphone, one change at a time; failing mutes the member. */
  private applyMicrophone(): void {
    const room = this.room;
    if (!room) {
      return;
    }
    const enabled = this.wantsMicrophone();
    this.microphone = this.microphone.then(() =>
      room.setMicrophone(enabled).catch((error: unknown) => {
        console.error(`Could not ${enabled ? 'open' : 'close'} the microphone`, error);
        if (enabled && room === this.room) {
          this.set({ problem: 'microphone' });
          this.setMute(true);
        }
      }),
    );
  }

  /** Applies the volumes in the settings, and 100% to those taken out of them. */
  private applyGains(): void {
    const { room, server } = this;
    if (!room || !server) {
      return;
    }
    const gains = gainsOn(this.deps.settings.get().voice, server.server.fingerprint);
    this.gains = applyGains(room, gains, this.gains);
  }

  private settingsChanged(): void {
    this.applyGains();
    this.applyMicrophone();
    void this.followDevices();
  }

  /** Switches to the devices the settings and the connected devices now give. */
  private async followDevices(): Promise<void> {
    const room = this.room;
    if (!room || !this.devices) {
      return;
    }
    const known = await this.listDevices();
    const settings = this.deps.settings.get();
    const next = roomDevices(settings, known ?? []);
    // A listing that failed says nothing about the camera: it is not unplugged.
    if (room === this.room && known) {
      const cameras = known.filter((device) => device.kind === 'camera');
      this.camera.follow(
        cameraDevice(settings, known),
        cameras.map((d) => d.deviceId),
      );
    }
    for (const kind of ['microphone', 'speaker'] as const) {
      if (room === this.room && this.devices && next[kind] !== this.devices[kind]) {
        this.devices = { ...this.devices, [kind]: next[kind] };
        await room.switchDevice(kind, next[kind]).catch((error: unknown) => {
          console.error(`Could not switch the ${kind}`, error);
        });
      }
    }
  }

  /** The devices connected, or `undefined` when they could not be listed. */
  private async listDevices() {
    try {
      return await this.deps.media.list();
    } catch (error) {
      console.error('Could not list the media devices', error);
      return undefined;
    }
  }

  private set(change: Partial<VoiceView>): void {
    this.view = { ...this.view, ...change };
    this.listeners.emit();
  }
}

/** Disconnects a room that is done with, if any. */
async function disconnect(room: VoiceRoom | undefined): Promise<void> {
  await room?.disconnect().catch((error: unknown) => console.error('Could not leave voice', error));
}
