// The one voice session of the app (docs/architecture.md): joining a voice channel with a
// token from its server, the microphone and speakers chosen in the settings, mute, deafen
// and push-to-talk, everyone's volume, and who is speaking. Joining another channel, on
// any server, leaves the current one. Views read it through `useSyncExternalStore`.

import type { VoiceToken } from '@partycast/protocol';

import type { ServerFailure } from '../../shared/servers';
import type { Settings } from '../../shared/settings';
import { Listeners } from '../app/listeners';
import type { RestResult } from '../connection/rest';
import type { VoiceSwitches } from '../connection/standing';
import type { MediaPort } from '../devices/media';
import { roomDevices } from './devices';
import type {
  Quality,
  RoomDevices,
  RoomEnd,
  RoomEvents,
  RoomFactory,
  VoiceRoom,
  VoiceStats,
} from './room';
import { gainsOn } from './volumes';

/** What a voice session needs from a server's connection. */
export interface VoiceServer {
  readonly server: { readonly origin: string; readonly fingerprint: string };
  /** Where the room is reached: the server's LiveKit URL, or its origin. */
  readonly mediaUrl: string;
  voiceToken(channelId: number): Promise<RestResult<Pick<VoiceToken, 'token' | 'sources'>>>;
  setVoice(switches: VoiceSwitches | undefined): void;
  /** The server refused with `feature_disabled`. */
  voiceWithdrawn(): void;
}

/** The settings, as the settings client offers them. */
export interface VoiceSettingsSource {
  get(): Settings;
  subscribe(listener: () => void): () => void;
}

export interface VoiceDeps {
  readonly createRoom: RoomFactory;
  readonly media: MediaPort;
  readonly settings: VoiceSettingsSource;
}

export type VoicePhase = 'idle' | 'joining' | 'connected' | 'reconnecting';

/** Why voice stopped or the microphone is off; shown until dismissed. */
export type VoiceProblem =
  | RoomEnd
  /** The media server could not be reached. */
  | 'media_unreachable'
  /** The microphone could not be opened: refused, or missing. */
  | 'microphone'
  /** The server refused the token, or could not be asked for one. */
  | { readonly refused: ServerFailure };

export interface VoiceView {
  readonly phase: VoicePhase;
  /** The channel joined or being joined. */
  readonly channel: { readonly origin: string; readonly channelId: number } | undefined;
  readonly selfMute: boolean;
  readonly selfDeaf: boolean;
  /** The token does not let the member publish their microphone: they only listen. */
  readonly listenOnly: boolean;
  /** The push-to-talk key is held. */
  readonly talking: boolean;
  /** Member ids speaking now in the channel, the member's own included. */
  readonly speaking: ReadonlySet<number>;
  readonly quality: Quality;
  readonly problem: VoiceProblem | undefined;
}

const IDLE: VoiceView = {
  phase: 'idle',
  channel: undefined,
  selfMute: false,
  selfDeaf: false,
  listenOnly: false,
  talking: false,
  speaking: new Set(),
  quality: 'unknown',
  problem: undefined,
};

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

  constructor(private readonly deps: VoiceDeps) {
    deps.settings.subscribe(() => this.settingsChanged());
    deps.media.onChange(() => void this.followDevices());
  }

  readonly getView = (): VoiceView => this.view;

  readonly subscribe = this.listeners.add;

  /**
   * Whether the member is in, or joining, voice on the server at `origin`, and in its
   * channel `channelId` if one is given.
   */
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
    this.set({ listenOnly: !mayPublishMicrophone(token.value) });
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
    const { room, server, view } = this;
    this.room = undefined;
    this.server = undefined;
    this.devices = undefined;
    server?.setVoice(undefined);
    this.view = { ...IDLE, selfMute: view.selfMute, selfDeaf: view.selfDeaf, problem };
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

  /** The voice statistics, while connected. */
  stats(): Promise<VoiceStats | undefined> {
    return this.room ? this.room.stats() : Promise.resolve(undefined);
  }

  /**
   * Connects a room for this join, unless a leave or another join overtook it. One that
   * overtakes it while the room connects disconnects the room: by then it is `this.room`.
   */
  private async connect(server: VoiceServer, token: string, generation: number): Promise<void> {
    const listed = await this.listDevices();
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
      state: (state, end) => {
        if (!current()) {
          return;
        }
        if (state === 'disconnected') {
          this.finish(end);
        } else if (state !== 'connecting' && this.view.phase !== 'joining') {
          this.set({ phase: state });
        }
      },
      speakers: (identities) => current() && this.set({ speaking: memberIds(identities) }),
      quality: (quality) => current() && this.set({ quality }),
    };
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
    const { phase, selfMute, selfDeaf, listenOnly, talking } = this.view;
    const pushToTalk = this.deps.settings.get().voice.inputMode === 'pushToTalk';
    const live = phase === 'connected' || phase === 'reconnecting';
    return live && !listenOnly && !selfMute && !selfDeaf && (!pushToTalk || talking);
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
    const now = new Set(gains.map(([identity]) => identity));
    for (const identity of this.gains) {
      if (!now.has(identity)) {
        room.setVolume(identity, 1);
      }
    }
    for (const [identity, gain] of gains) {
      room.setVolume(identity, gain);
    }
    this.gains = now;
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
    const next = roomDevices(this.deps.settings.get(), await this.listDevices());
    for (const kind of ['microphone', 'speaker'] as const) {
      if (room === this.room && this.devices && next[kind] !== this.devices[kind]) {
        this.devices = { ...this.devices, [kind]: next[kind] };
        await room.switchDevice(kind, next[kind]).catch((error: unknown) => {
          console.error(`Could not switch the ${kind}`, error);
        });
      }
    }
  }

  private async listDevices() {
    try {
      return await this.deps.media.list();
    } catch (error) {
      console.error('Could not list the media devices', error);
      return [];
    }
  }

  private set(change: Partial<VoiceView>): void {
    this.view = { ...this.view, ...change };
    this.listeners.emit();
  }
}

/** Participant identities as member ids; anything else is not a member. */
function memberIds(identities: readonly string[]): Set<number> {
  const ids = identities.filter((identity) => /^[1-9][0-9]{0,15}$/.test(identity)).map(Number);
  return new Set(ids.filter(Number.isSafeInteger));
}

/** Whether a token lets the member publish their microphone (voice.md §2, sources). */
function mayPublishMicrophone({ sources }: Pick<VoiceToken, 'sources'>): boolean {
  return Array.isArray(sources) && sources.includes('microphone');
}

/** Disconnects a room that is done with, if any. */
async function disconnect(room: VoiceRoom | undefined): Promise<void> {
  await room?.disconnect().catch((error: unknown) => console.error('Could not leave voice', error));
}
