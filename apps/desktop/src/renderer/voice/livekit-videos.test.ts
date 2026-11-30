// LiveKitVideos against livekit-client's own Room, for the order of its events in a full
// reconnect: no connection is made.

import {
  type RemoteParticipant,
  type RemoteTrackPublication,
  Room,
  RoomEvent,
} from 'livekit-client';
import { describe, expect, it, vi } from 'vitest';

import { LiveKitVideos } from './livekit-videos';

function setup() {
  const room = new Room();
  const events = { shares: vi.fn(), cameras: vi.fn(), audible: vi.fn() };
  new LiveKitVideos(room, events);
  return { room, events };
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
