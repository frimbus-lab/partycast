// Others' videos over livekit-client (media policy): screen shares, with their audio, and
// cameras, each subscribed only while a video element shows it, and who publishes which.
// Cameras are simulcast, and adaptive streaming picks their layer by the element's size.
// A video unpublished by a participant still in the room ended on purpose; one that goes
// with its participant, as a reconnect does, may come back. Covered by the voice
// end-to-end tests.

import {
  type RemoteParticipant,
  type RemoteTrack,
  type RemoteTrackPublication,
  type Room,
  RoomEvent,
  Track,
} from 'livekit-client';

import type { RoomEvents, VoiceRoom } from './room';
import { parseVideoKey, type VideoKind, videoKey } from './videos';

/** The sources each kind of video brings: a screen share comes with its audio. */
const SOURCES: Readonly<Record<VideoKind, readonly Track.Source[]>> = {
  screen: [Track.Source.ScreenShare, Track.Source.ScreenShareAudio],
  camera: [Track.Source.Camera],
};

/** The video source that says a kind is published. */
const VIDEO: Readonly<Record<VideoKind, Track.Source>> = {
  screen: Track.Source.ScreenShare,
  camera: Track.Source.Camera,
};

const kindOf = (source: Track.Source): VideoKind | undefined =>
  (Object.keys(SOURCES) as VideoKind[]).find((kind) => SOURCES[kind].includes(source));

export class LiveKitVideos {
  /** The elements showing each video, by `videoKey` with the identity. */
  private readonly viewers = new Map<string, Set<HTMLVideoElement>>();
  private reportDue = false;
  /** The participant session that published each video, by track sid. */
  private readonly sessions = new Map<string, string>();

  constructor(
    private readonly room: Room,
    private readonly events: Pick<RoomEvents, 'shares' | 'cameras' | 'ended' | 'audible'>,
  ) {
    room
      .on(RoomEvent.TrackPublished, (publication, participant) =>
        this.arrived(publication, participant),
      )
      .on(RoomEvent.TrackUnpublished, (publication, participant) => {
        this.unpublished(publication, participant);
        this.reportSoon();
      })
      .on(RoomEvent.ParticipantDisconnected, () => this.reportSoon())
      .on(RoomEvent.Reconnected, () => this.reportSoon())
      .on(RoomEvent.TrackSubscribed, (track, _publication, participant) =>
        this.show(track, participant),
      );
  }

  port(): Pick<VoiceRoom, 'watchVideo' | 'videoStats'> {
    return {
      watchVideo: (identity, kind, video) => this.watch(identity, kind, video),
      videoStats: () => this.stats(),
    };
  }

  /** Tells who publishes which video, and which shares have sound; on every change. */
  report(): void {
    const participants = [...this.room.remoteParticipants.values()];
    for (const participant of participants) {
      for (const source of Object.values(VIDEO)) {
        const publication = participant.getTrackPublication(source);
        if (publication) {
          this.sessions.set(publication.trackSid, participant.sid);
        }
      }
    }
    const publishing = (source: Track.Source) =>
      participants
        .filter((participant) => participant.getTrackPublication(source))
        .map((participant) => participant.identity);
    this.events.shares(publishing(VIDEO.screen));
    this.events.audible(publishing(Track.Source.ScreenShareAudio));
    this.events.cameras(publishing(VIDEO.camera));
  }

  /**
   * Reports once the current step of LiveKit is done. A full reconnect unwinds every other
   * participant while the room still reads connected, and only then says it reconnects; and
   * once connected again, it sends the publications it held back right after. Waiting a
   * microtask lets the departures count as part of the reconnect, and the reconnect end
   * with the room as it is.
   */
  private reportSoon(): void {
    if (this.reportDue) {
      return;
    }
    this.reportDue = true;
    queueMicrotask(() => {
      this.reportDue = false;
      this.report();
    });
  }

  /** The stats reports of each video shown and subscribed, by its key. */
  private async stats(): Promise<ReadonlyMap<string, Iterable<unknown>>> {
    const shown = [...this.viewers.keys()].flatMap((key) => {
      const { kind, memberId } = parseVideoKey(key);
      const track = this.room.remoteParticipants
        .get(String(memberId))
        ?.getTrackPublication(VIDEO[kind])?.videoTrack;
      return track ? [{ key, track }] : [];
    });
    const reports = await Promise.all(
      shown.map(async ({ key, track }) => {
        const report = await track.getRTCStatsReport();
        return [key, [...(report?.values() ?? [])]] as const;
      }),
    );
    return new Map(reports);
  }

  private watch(identity: string, kind: VideoKind, video: HTMLVideoElement): () => void {
    const key = keyOf(identity, kind);
    const viewers = this.viewers.get(key) ?? new Set();
    viewers.add(video);
    this.viewers.set(key, viewers);
    for (const publication of this.publications(identity, kind)) {
      publication.setSubscribed(true);
      if (publication.kind === Track.Kind.Video) {
        publication.track?.attach(video);
      }
    }
    return () => this.unwatch(identity, kind, video);
  }

  /**
   * Stops showing a video in `video`, unsubscribing once no element shows it. The check
   * waits for a microtask: React runs the cleanup of an element it removes and the effect
   * of the one that replaces it (a card's camera becoming a stream's tile) in one commit,
   * so by then the new one counts, and LiveKit does not start the video over.
   */
  private unwatch(identity: string, kind: VideoKind, video: HTMLVideoElement): void {
    const key = keyOf(identity, kind);
    const viewers = this.viewers.get(key);
    viewers?.delete(video);
    if (viewers?.size === 0) {
      this.viewers.delete(key);
    }
    for (const publication of this.publications(identity, kind)) {
      publication.track?.detach(video);
    }
    queueMicrotask(() => {
      if (!this.viewers.has(key)) {
        for (const publication of this.publications(identity, kind)) {
          publication.setSubscribed(false);
        }
      }
    });
  }

  private publications(identity: string, kind: VideoKind): RemoteTrackPublication[] {
    const participant = this.room.remoteParticipants.get(identity);
    return [...(participant?.trackPublications.values() ?? [])].filter((publication) =>
      SOURCES[kind].includes(publication.source),
    );
  }

  /**
   * Whether a video went because its participant stopped it: they are still in the room,
   * in the session that published it. Leaving, or joining again in a new session as a full
   * reconnect does (LiveKit may report the new session before the old one leaves), is not.
   */
  private unpublished(publication: RemoteTrackPublication, participant: RemoteParticipant): void {
    const kind = (Object.keys(VIDEO) as VideoKind[]).find((k) => VIDEO[k] === publication.source);
    const session = this.sessions.get(publication.trackSid);
    this.sessions.delete(publication.trackSid);
    const present = this.room.remoteParticipants.get(participant.identity) === participant;
    if (kind && present && session === participant.sid) {
      this.events.ended(participant.identity, kind);
    }
  }

  /** A video published again while watched is subscribed again. */
  private arrived(publication: RemoteTrackPublication, participant: RemoteParticipant): void {
    const kind = kindOf(publication.source);
    if (kind && this.viewers.has(keyOf(participant.identity, kind))) {
      publication.setSubscribed(true);
    }
    this.report();
  }

  private show(track: RemoteTrack, participant: RemoteParticipant): void {
    const kind = kindOf(track.source);
    if (!kind || track.kind !== Track.Kind.Video) {
      return;
    }
    for (const video of this.viewers.get(keyOf(participant.identity, kind)) ?? []) {
      track.attach(video);
    }
  }
}

function keyOf(identity: string, kind: VideoKind): string {
  return videoKey(kind, Number(identity));
}
