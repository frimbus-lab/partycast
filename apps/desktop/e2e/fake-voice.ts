// A fake microphone that keeps talking, for the specs that expect the speaking indicator.
//
// Chromium's default fake microphone beeps for 20 ms every 500 ms. LiveKit counts a
// participant as speaking only when, within each 400 ms window, at least 40% of the
// audio is louder than -35 dBov (LiveKit measures by RTP timestamps). The beep qualifies
// only for a moment after the microphone opens, while packets are still sparse and a
// beep's packet spans the gap before it; once audio flows every 20 ms, a beep is at most
// a tenth of a window and the indicator never lights again. A test that looks after that
// moment (a slow runner gets there later) waits in vain.
//
// This sound is continuous and voice-like instead: a fundamental gliding between 150 and
// 300 Hz with two harmonics, under a syllable-rate envelope that never falls silent, so
// noise suppression does not learn it as noise.

import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const RATE = 48_000;
const SECONDS = 2;
const HEADER_BYTES = 44;

/** One sample of the voice at `t` seconds, given the fundamental's phase. */
function voiceSample(t: number, phase: number): number {
  const envelope = 0.7 + 0.3 * Math.sin(2 * Math.PI * 4 * t);
  return 0.25 * envelope * (Math.sin(phase) + Math.sin(2 * phase) / 2 + Math.sin(3 * phase) / 4);
}

/** A mono 16-bit PCM WAV of the voice. */
function voiceWav(): Buffer {
  const samples = RATE * SECONDS;
  const wav = Buffer.alloc(HEADER_BYTES + samples * 2);
  wav.write('RIFF', 0);
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20); // PCM
  wav.writeUInt16LE(1, 22); // mono
  wav.writeUInt32LE(RATE, 24);
  wav.writeUInt32LE(RATE * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(samples * 2, 40);
  let phase = 0;
  for (let i = 0; i < samples; i++) {
    const t = i / RATE;
    // Whole cycles of the glide (0.5 Hz) and the envelope fit the loop, so it repeats smoothly.
    phase += (2 * Math.PI * (225 + 75 * Math.sin(Math.PI * t))) / RATE;
    wav.writeInt16LE(Math.round(voiceSample(t, phase) * 32_767), HEADER_BYTES + i * 2);
  }
  return wav;
}

/**
 * Writes the voice into `directory` and returns the Chromium switches for a fake
 * microphone that plays it in a loop.
 */
export async function fakeVoice(directory: string): Promise<string[]> {
  const file = join(directory, 'fake-voice.wav');
  await writeFile(file, voiceWav());
  return [
    '--use-fake-device-for-media-stream',
    '--use-fake-ui-for-media-stream',
    `--use-file-for-fake-audio-capture=${file}`,
  ];
}
