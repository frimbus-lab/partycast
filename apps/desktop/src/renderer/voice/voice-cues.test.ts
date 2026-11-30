import { act, fireEvent, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { settle } from '../test-support/chat';
import { inLounge, joinLounge, panel } from '../test-support/lounge';
import { VoiceCues } from './voice-cues';

async function withCues() {
  const lounge = await joinLounge({ voice: [inLounge(2)] });
  const stop = new VoiceCues(lounge.services).start();
  const played = () => lounge.services.cues.play.mock.calls.map(([cue]) => cue);
  return { ...lounge, stop, played };
}

describe('the voice cues', () => {
  it('chime muting, others arriving and departing, and leaving; not the state found', async () => {
    const { push, played, services } = await withCues();
    expect(played()).toEqual([]);
    fireEvent.click(panel().getByRole('button', { name: 'Mute' }));
    await push({ type: 'voiceJoined', voiceState: inLounge(3) });
    await push({ type: 'voiceLeft', memberId: 2, channelId: 5 });
    fireEvent.click(panel().getByRole('button', { name: 'Leave voice' }));
    await settle();
    expect(played()).toEqual(['mute', 'arrive', 'depart', 'leave']);
    expect(services.cues.play).toHaveBeenCalledWith('mute', { volume: 0.5, sinkId: 'default' });
  });

  it('stays quiet while deafened, and with sounds off', async () => {
    const { push, played, services } = await withCues();
    fireEvent.click(panel().getByRole('button', { name: 'Deafen' }));
    await push({ type: 'voiceJoined', voiceState: inLounge(3) });
    expect(played()).toEqual([]);
    fireEvent.click(panel().getByRole('button', { name: 'Deafen' }));
    expect(played()).toEqual(['unmute']);
    await act(async () => {
      await services.settings.changeFrom((current) => ({
        voice: { ...current.voice, sounds: false },
      }));
    });
    await push({ type: 'voiceLeft', memberId: 3, channelId: 5 });
    expect(played()).toEqual(['unmute']);
  });

  it('plays on the speakers voice uses, and stops when asked', async () => {
    const { services, stop, push, played } = await withCues();
    services.media.plug([{ kind: 'speaker', deviceId: 'hdmi', label: 'Monitor' }]);
    await act(async () => {
      await services.settings.changeFrom((current) => ({
        devices: { ...current.devices, speaker: { id: 'hdmi', label: 'Monitor' } },
      }));
    });
    await settle();
    await push({ type: 'voiceJoined', voiceState: inLounge(3) });
    expect(services.cues.play).toHaveBeenLastCalledWith('arrive', { volume: 0.5, sinkId: 'hdmi' });
    stop();
    await push({ type: 'voiceLeft', memberId: 3, channelId: 5 });
    expect(played()).toEqual(['arrive']);
    expect(screen.getByRole('region', { name: 'Voice' })).toBeTruthy();
  });
});
