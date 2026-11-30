// The cues' chimes, synthesised with Web Audio: each tone a sine with a short attack and
// an exponential fade, played on the speakers voice uses. One audio context serves every
// cue, created at the first, moved when the speakers change, and suspended when idle. A
// cue that cannot play is skipped: it is feedback, and must never get in the way of
// voice. Covered by the voice end-to-end tests' runs; jsdom has no Web Audio.

import { CUE_TONES, type Cue, type CuePort, type Tone } from './cues';

/** The loudest a cue plays, at 100%: chimes sit well under voices. */
const PEAK = 0.09;

/** How long the context stays awake after a cue; running, it holds the speakers open. */
const IDLE_MS = 3000;

type Output = Parameters<CuePort['play']>[1];

export function webAudioCues(): CuePort {
  const chimes = new Chimes();
  return { play: (cue, output) => chimes.play(cue, output) };
}

/** Chromium's `AudioContext.setSinkId`, not in TypeScript's DOM types yet. */
type Sinkable = AudioContext & { setSinkId?(sinkId: string): Promise<void> };

class Chimes {
  private context: Sinkable | undefined;
  /** The speakers the context plays on, once it has moved there. */
  private sink = 'default';
  private idle: number | undefined;

  play(cue: Cue, output: Output): void {
    try {
      this.context ??= new AudioContext();
      const context = this.context;
      const tones = schedule(context, CUE_TONES[cue], PEAK * output.volume);
      this.moveTo(context, output.sinkId)
        .then(() => context.resume())
        .then(() => {
          tones();
          this.sleepLater(context);
        })
        .catch((error: unknown) => console.error('Could not play a sound', error));
    } catch (error) {
      console.error('Could not play a sound', error);
    }
  }

  /** Moves the context to the speakers `sinkId` names; on failure, it stays where it was. */
  private moveTo(context: Sinkable, sinkId: string): Promise<void> {
    if (sinkId === this.sink || !context.setSinkId) {
      return Promise.resolve();
    }
    return context.setSinkId(sinkId === 'default' ? '' : sinkId).then(
      () => {
        this.sink = sinkId;
      },
      (error: unknown) => console.error('Could not play sounds on the chosen speakers', error),
    );
  }

  /** Suspends the context once no cue has played for a while, letting the speakers go. */
  private sleepLater(context: AudioContext): void {
    window.clearTimeout(this.idle);
    this.idle = window.setTimeout(() => {
      context.suspend().catch(() => undefined);
    }, IDLE_MS);
  }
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
