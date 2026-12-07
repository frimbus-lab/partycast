// The member's own screen share over livekit-client (docs/architecture.md, media policy):
// H.264 in one layer, motion content, frame rate kept over resolution, at the size, frame
// rate and bitrate of the preset chosen in the picker, the bitrate changeable while live;
// one application's sound published as its audio (ADR 0027); a silent preview of it for
// the member; and what the server lets the member publish.
// Others' shares are livekit-videos.ts's. Covered by the voice end-to-end tests.

import type { MediaSource } from '@partycast/protocol';
import {
  AudioPresets,
  type LocalTrackPublication,
  type Participant,
  type Room,
  RoomEvent,
  Track,
} from 'livekit-client';

import type { RoomEvents, ScreenShare, VoiceRoom } from './room';
import { captureOptions, publishOptions } from './share-options';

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

export class LiveKitShares {
  constructor(
    private readonly room: Room,
    private readonly events: Pick<RoomEvents, 'sharing' | 'sources'>,
  ) {
    room
      .on(RoomEvent.LocalTrackPublished, (publication) => this.published(publication))
      .on(RoomEvent.LocalTrackUnpublished, (publication) => this.unpublished(publication))
      .on(RoomEvent.ParticipantPermissionsChanged, (_previous, participant) => {
        if (participant.isLocal) {
          this.events.sources(sourcesOf(participant.permissions));
        }
      });
  }

  /** The room's screen-share methods. */
  port(): Pick<
    VoiceRoom,
    | 'setScreenShare'
    | 'setShareBitrate'
    | 'shareStats'
    | 'setShareSound'
    | 'previewShare'
    | 'shareTracks'
  > {
    return {
      shareTracks: () => this.tracks(),
      setScreenShare: (share) => this.set(share),
      setShareBitrate: (bitrate) => this.setBitrate(bitrate),
      shareStats: () => this.stats(),
      setShareSound: (track) => this.setSound(track),
      previewShare: (video) => this.preview(video),
    };
  }

  /**
   * Shows the share being sent in `video`: the local track, so it costs no encode and no
   * bandwidth. The element is muted, so the member never hears their own sound back.
   */
  private preview(video: HTMLVideoElement): () => void {
    video.muted = true;
    const track = this.room.localParticipant.getTrackPublication(Track.Source.ScreenShare)?.track;
    track?.attach(video);
    return () => {
      track?.detach(video);
    };
  }

  async set(share: ScreenShare | undefined): Promise<void> {
    const local = this.room.localParticipant;
    if (!share) {
      await local.setScreenShareEnabled(false);
      return;
    }
    await local.setScreenShareEnabled(true, captureOptions(share), publishOptions(share.preset));
  }

  /**
   * Publishes an application's sound as the share's audio: stereo music quality, without
   * the silence suppression and redundancy meant for speech; or takes it down.
   */
  async setSound(track: MediaStreamTrack | undefined): Promise<void> {
    const local = this.room.localParticipant;
    const published = local.getTrackPublication(Track.Source.ScreenShareAudio)?.track;
    if (published) {
      await local.unpublishTrack(published);
    }
    if (track) {
      await local.publishTrack(track, {
        source: Track.Source.ScreenShareAudio,
        audioPreset: AudioPresets.musicHighQualityStereo,
        forceStereo: true,
        dtx: false,
        red: false,
      });
    }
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

  /** The live share's capture tracks, as published here. */
  private tracks() {
    const local = this.room.localParticipant;
    const track = (source: Track.Source) => local.getTrackPublication(source)?.track;
    return {
      video: track(Track.Source.ScreenShare)?.mediaStreamTrack,
      audio: track(Track.Source.ScreenShareAudio)?.mediaStreamTrack,
    };
  }

  /** The stats report of the share's video, as WebRTC gives it; none while not sharing. */
  async stats(): Promise<Iterable<unknown> | undefined> {
    const track = this.room.localParticipant.getTrackPublication(Track.Source.ScreenShare)?.track;
    return (await track?.getRTCStatsReport())?.values();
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
}
