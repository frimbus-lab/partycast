// Screen shares over livekit-client (docs/architecture.md, media policy): the member's own
// share as H.264 in one layer, motion content, frame rate kept over resolution, at a
// preset bitrate changeable while live; others' shares subscribed only while a video
// element shows them, with their audio. Covered by the voice end-to-end tests.

import type { MediaSource } from '@partycast/protocol';
import {
  type LocalTrackPublication,
  type Participant,
  type RemoteParticipant,
  type RemoteTrack,
  type RemoteTrackPublication,
  type Room,
  RoomEvent,
  type ScreenShareCaptureOptions,
  Track,
  type TrackPublication,
  type TrackPublishOptions,
} from 'livekit-client';

import type { RoomEvents, ScreenShare, VoiceRoom } from './room';

function captureOptions(audio: boolean): ScreenShareCaptureOptions {
  return {
    audio,
    systemAudio: audio ? 'include' : 'exclude',
    resolution: { width: 1920, height: 1080, frameRate: 60 },
    contentHint: 'motion',
    selfBrowserSurface: 'exclude',
    surfaceSwitching: 'exclude',
  };
}

function publishOptions(bitrate: number): TrackPublishOptions {
  return {
    videoCodec: 'h264',
    backupCodec: false,
    simulcast: false,
    screenShareEncoding: { maxBitrate: bitrate, maxFramerate: 60 },
    degradationPreference: 'maintain-framerate',
  };
}

/** LiveKit's track sources (`TrackSource` in its protocol) by number. */
const SOURCES: Readonly<Record<number, MediaSource>> = {
  1: 'camera',
  2: 'microphone',
  3: 'screenShare',
  4: 'screenShareAudio',
};

/** What a participant may publish: nothing without `canPublish`, every source for an empty list. */
function sourcesOf(permissions: Participant['permissions']): MediaSource[] {
  if (!permissions?.canPublish) {
    return [];
  }
  const listed = permissions.canPublishSources;
  return listed.length === 0
    ? Object.values(SOURCES)
    : listed.flatMap((source: number) => SOURCES[source] ?? []);
}

const isScreen = (publication: TrackPublication) =>
  publication.source === Track.Source.ScreenShare ||
  publication.source === Track.Source.ScreenShareAudio;

export class LiveKitShares {
  /** The video elements showing each participant's share. */
  private readonly viewers = new Map<string, Set<HTMLVideoElement>>();

  constructor(
    private readonly room: Room,
    private readonly events: Pick<RoomEvents, 'sharing' | 'shares' | 'sources'>,
  ) {
    room
      .on(RoomEvent.LocalTrackPublished, (publication) => this.published(publication))
      .on(RoomEvent.LocalTrackUnpublished, (publication) => this.unpublished(publication))
      .on(RoomEvent.TrackPublished, (publication, participant) =>
        this.arrived(publication, participant),
      )
      .on(RoomEvent.TrackUnpublished, () => this.report())
      .on(RoomEvent.ParticipantDisconnected, () => this.report())
      .on(RoomEvent.TrackSubscribed, (track, _publication, participant) =>
        this.show(track, participant),
      )
      .on(RoomEvent.ParticipantPermissionsChanged, (_previous, participant) => {
        if (participant.isLocal) {
          this.events.sources(sourcesOf(participant.permissions));
        }
      });
  }

  /** The room's screen-share methods. */
  port(): Pick<VoiceRoom, 'setScreenShare' | 'setShareBitrate' | 'watchShare'> {
    return {
      setScreenShare: (share) => this.set(share),
      setShareBitrate: (bitrate) => this.setBitrate(bitrate),
      watchShare: (identity, video) => this.watch(identity, video),
    };
  }

  /** Tells who shares; called once connected, then on every change. */
  report(): void {
    const sharing = [...this.room.remoteParticipants.values()].filter((participant) =>
      participant.getTrackPublication(Track.Source.ScreenShare),
    );
    this.events.shares(sharing.map((participant) => participant.identity));
  }

  async set(share: ScreenShare | undefined): Promise<void> {
    const local = this.room.localParticipant;
    if (!share) {
      await local.setScreenShareEnabled(false);
      return;
    }
    await local.setScreenShareEnabled(
      true,
      captureOptions(share.audio),
      publishOptions(share.bitrate),
    );
  }

  async setBitrate(bitrate: number): Promise<void> {
    const publication = this.room.localParticipant.getTrackPublication(Track.Source.ScreenShare);
    const sender = publication?.track?.sender;
    if (!sender) {
      return;
    }
    const parameters = sender.getParameters();
    for (const encoding of parameters.encodings) {
      encoding.maxBitrate = bitrate;
    }
    await sender.setParameters(parameters);
  }

  watch(identity: string, video: HTMLVideoElement): () => void {
    const viewers = this.viewers.get(identity) ?? new Set();
    viewers.add(video);
    this.viewers.set(identity, viewers);
    for (const publication of this.screenOf(identity)) {
      publication.setSubscribed(true);
      if (publication.kind === Track.Kind.Video) {
        publication.track?.attach(video);
      }
    }
    return () => this.unwatch(identity, video);
  }

  private unwatch(identity: string, video: HTMLVideoElement): void {
    const viewers = this.viewers.get(identity);
    viewers?.delete(video);
    const watched = viewers !== undefined && viewers.size > 0;
    if (!watched) {
      this.viewers.delete(identity);
    }
    for (const publication of this.screenOf(identity)) {
      publication.track?.detach(video);
      if (!watched) {
        publication.setSubscribed(false);
      }
    }
  }

  private screenOf(identity: string): RemoteTrackPublication[] {
    const participant = this.room.remoteParticipants.get(identity);
    return [...(participant?.trackPublications.values() ?? [])].filter(isScreen);
  }

  private published(publication: LocalTrackPublication): void {
    if (publication.source === Track.Source.ScreenShare) {
      this.events.sharing(true);
    }
  }

  /**
   * The share ended, by the member or because its source went away: its audio goes too.
   * A reconnect also unpublishes it, with the track still live, and publishes it again;
   * that is no end.
   */
  private unpublished(publication: LocalTrackPublication): void {
    const ended = publication.track?.mediaStreamTrack.readyState === 'ended';
    if (publication.source !== Track.Source.ScreenShare || !ended) {
      return;
    }
    const local = this.room.localParticipant;
    const audio = local.getTrackPublication(Track.Source.ScreenShareAudio)?.track;
    if (audio) {
      local.unpublishTrack(audio).catch((error: unknown) => {
        console.error('Could not stop sharing audio', error);
      });
    }
    this.events.sharing(false);
  }

  private arrived(publication: RemoteTrackPublication, participant: RemoteParticipant): void {
    if (isScreen(publication) && this.viewers.has(participant.identity)) {
      publication.setSubscribed(true);
    }
    this.report();
  }

  private show(track: RemoteTrack, participant: RemoteParticipant): void {
    if (track.source !== Track.Source.ScreenShare) {
      return;
    }
    for (const video of this.viewers.get(participant.identity) ?? []) {
      track.attach(video);
    }
  }
}
