// An application's sound as a `MediaStreamTrack` (ADR 0027): an AudioContext at the
// helper's 48 kHz runs the worklet (worklet.ts) into a MediaStream destination, and the
// port from the main process goes straight to the worklet. Web Audio, which jsdom lacks:
// the logic is the player's (pcm-player.ts), tested; this runs in the app.

import {
  APP_AUDIO_CHANNELS,
  APP_AUDIO_PORT_MESSAGE,
  APP_AUDIO_SAMPLE_RATE,
} from '../../../shared/app-audio';
import { PROCESSOR } from './chunks';
import workletUrl from './worklet.ts?worker&url';

export interface AppAudioTrack {
  readonly track: MediaStreamTrack;
  /** Stops playing, closes the port and the context. */
  stop(): void;
}

/** Plays what arrives on `port` into a new track; rejects if Web Audio refuses. */
export async function appAudioTrack(port: MessagePort): Promise<AppAudioTrack> {
  const context = new AudioContext({
    sampleRate: APP_AUDIO_SAMPLE_RATE,
    latencyHint: 'interactive',
  });
  try {
    await context.audioWorklet.addModule(workletUrl);
    const node = new AudioWorkletNode(context, PROCESSOR, {
      numberOfInputs: 0,
      outputChannelCount: [APP_AUDIO_CHANNELS],
    });
    const destination = context.createMediaStreamDestination();
    node.connect(destination);
    node.port.postMessage(port, [port]);
    const [track] = destination.stream.getAudioTracks();
    if (!track) {
      throw new Error('No audio track from the destination');
    }
    return { track, stop: () => stop(context, node, track) };
  } catch (error) {
    port.close();
    await context.close().catch(() => undefined);
    throw error;
  }
}

function stop(context: AudioContext, node: AudioWorkletNode, track: MediaStreamTrack): void {
  node.port.onmessage = ({ data }) => console.info('Application sound played', data);
  node.port.postMessage('stop');
  node.disconnect();
  track.stop();
  context.close().catch((error: unknown) => console.error('Could not close the sound', error));
}

/**
 * The next port the main process sends for an application's sound (preload/index.ts).
 * Listen before asking for it: the port can arrive before the answer. Rejects after
 * `timeoutMs`, or when `signal` aborts.
 */
export function nextAppAudioPort(timeoutMs: number, signal: AbortSignal): Promise<MessagePort> {
  return new Promise((resolve, reject) => {
    const done = () => {
      clearTimeout(timer);
      window.removeEventListener('message', receive);
      signal.removeEventListener('abort', abort);
    };
    const abort = () => {
      done();
      reject(new Error('No longer waiting for the application sound'));
    };
    const timer = setTimeout(abort, timeoutMs);
    const receive = (event: MessageEvent) => {
      const [port] = event.ports;
      if (event.source === window && event.data === APP_AUDIO_PORT_MESSAGE && port) {
        done();
        resolve(port);
      }
    };
    window.addEventListener('message', receive);
    signal.addEventListener('abort', abort);
  });
}
