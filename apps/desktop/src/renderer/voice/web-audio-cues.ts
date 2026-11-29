// The cues' chimes, synthesised with Web Audio: each tone a sine with a short attack and
// an exponential fade, played on the speakers voice uses. One audio context serves every
// cue, created at the first and moved when the speakers change. A cue that cannot play
// is skipped: it is feedback, and must never get in the way of voice. Covered by the
// voice end-to-end tests' runs; jsdom has no Web Audio.

import { CUE_TONES, type CuePort, type Tone } from './cues';

/** The loudest a cue plays, at 100%: chimes sit well under voices. */
const PEAK = 0.09;

export function webAudioCues(): CuePort {
  let context: AudioContext | undefined;
  let sink = 'default';
  return {
    play: (cue, output) => {
      try {
        context ??= new AudioContext();
        if (output.sinkId !== sink) {
          sink = output.sinkId;
          moveTo(context, sink === 'default' ? '' : sink);
        }
        const play = schedule(context, CUE_TONES[cue], PEAK * output.volume);
        if (context.state === 'suspended') {
          context.resume().then(play, () => undefined);
        } else {
          play();
        }
      } catch (error) {
        console.error('Could not play a sound', error);
      }
    },
  };
}

/** Chromium's `AudioContext.setSinkId`, not in TypeScript's DOM types yet. */
type Sinkable = AudioContext & { setSinkId?(sinkId: string): Promise<void> };

/** Plays the context on the speakers `sinkId` names, `''` for the system's, where it can. */
function moveTo(context: Sinkable, sinkId: string): void {
  context.setSinkId?.(sinkId).catch((error: unknown) => {
    console.error('Could not play sounds on the chosen speakers', error);
  });
}

/** Plays `tones` one after the other at `peak` gain, once called. */
function schedule(context: AudioContext, tones: readonly Tone[], peak: number) {
  return () => {
    let at = context.currentTime + 0.005;
    for (const tone of tones) {
      at = playTone(context, tone, { at, peak }) + 0.012;
    }
  };
}

/** Plays one tone from `at`; returns when it ends. */
function playTone(context: AudioContext, tone: Tone, when: { at: number; peak: number }): number {
  const { at, peak } = when;
  const end = at + tone.duration;
  const oscillator = context.createOscillator();
  const envelope = context.createGain();
  oscillator.type = 'sine';
  oscillator.frequency.setValueAtTime(tone.frequency, at);
  envelope.gain.setValueAtTime(0.0001, at);
  envelope.gain.exponentialRampToValueAtTime(Math.max(peak, 0.0001), at + 0.008);
  envelope.gain.exponentialRampToValueAtTime(0.0001, end);
  oscillator.connect(envelope).connect(context.destination);
  oscillator.start(at);
  oscillator.stop(end);
  oscillator.addEventListener('ended', () => {
    oscillator.disconnect();
    envelope.disconnect();
  });
  return end;
}
