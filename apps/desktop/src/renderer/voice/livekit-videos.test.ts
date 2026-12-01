// LiveKitVideos against livekit-client's own Room, for the order of its events in a full
// reconnect: no connection is made.

import {
  type RemoteParticipant,
  type RemoteTrackPublication,
  Room,
  RoomEvent,
  Track,
} from 'livekit-client';
import { describe, expect, it, vi } from 'vitest';

import { LiveKitVideos } from './livekit-videos';

function setup() {
  const room = new Room();
  const events = { shares: vi.fn(), cameras: vi.fn(), ended: vi.fn(), audible: vi.fn() };
  const videos = new LiveKitVideos(room, events);
  return { room, events, videos };
}

/** A participant in the room, in session `sid`, sharing a screen. */
function sharing(room: Room, sid: string) {
  const share = { trackSid: 'TR_share', source: Track.Source.ScreenShare };
  const participant = {
    identity: '2',
    sid,
    trackPublications: new Map(),
    getTrackPublication: (source: Track.Source) =>
      source === Track.Source.ScreenShare ? share : undefined,
  } as unknown as RemoteParticipant;
  room.remoteParticipants.set('2', participant);
  return { participant, share: share as RemoteTrackPublication };
}

const someone = { identity: '2' } as RemoteParticipant;
const publication = {} as RemoteTrackPublication;

describe('who publishes which video, through a full reconnect', () => {
  it('reports departures once LiveKit is done unwinding, and only once', async () => {
    const { room, events } = setup();
    room.emit(RoomEvent.TrackUnpublished, publication, someone);
    room.emit(RoomEvent.ParticipantDisconnected, someone);
    room.emit(RoomEvent.ParticipantDisconnected, someone);
    expect(events.shares).not.toHaveBeenCalled();
    await Promise.resolve();
    expect(events.shares).toHaveBeenCalledTimes(1);
    expect(events.shares).toHaveBeenCalledWith([]);
  });

  it('reports again once reconnected, after the publications held back', async () => {
    const { room, events } = setup();
    room.emit(RoomEvent.Reconnected);
    expect(events.cameras).not.toHaveBeenCalled();
    await Promise.resolve();
    expect(events.cameras).toHaveBeenCalledWith([]);
  });
});

describe('a video that ends, and one that goes with its participant', () => {
  it('says a share stopped by a participant still in the room ended', () => {
    const { room, events, videos } = setup();
    const { participant, share } = sharing(room, 'PA_1');
    videos.report();
    room.emit(RoomEvent.TrackUnpublished, share, participant);
    expect(events.ended).toHaveBeenCalledWith('2', 'screen');
  });

  it('says nothing ended when the participant left, or came back in a new session', () => {
    const { room, events, videos } = setup();
    const { participant, share } = sharing(room, 'PA_1');
    videos.report();
    room.remoteParticipants.delete('2');
    room.emit(RoomEvent.TrackUnpublished, share, participant);
    const again = sharing(room, 'PA_1');
    videos.report();
    (again.participant as { sid: string }).sid = 'PA_2';
    room.emit(RoomEvent.TrackUnpublished, again.share, again.participant);
    room.emit(RoomEvent.TrackUnpublished, publication, someone);
    expect(events.ended).not.toHaveBeenCalled();
  });
});
