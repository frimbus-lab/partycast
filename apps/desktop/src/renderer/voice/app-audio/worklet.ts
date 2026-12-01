// The AudioWorklet that plays an application's sound into the share's audio track
// (ADR 0027). Loaded from the app's own origin (`script-src 'self'` covers worklets), it
// takes the port the main process's sound arrives on from its node, so samples reach the
// audio thread without passing through the page's main thread, and plays them through
// the jitter buffer (pcm-player.ts). Built as its own module by Vite (`?worker&url`).

import { isAppAudioChunk, PROCESSOR } from './chunks';
import { PcmPlayer } from './pcm-player';

/** The worklet scope's globals, which the DOM typings leave out. */
declare const AudioWorkletProcessor: {
  prototype: { readonly port: MessagePort };
  new (): { readonly port: MessagePort };
};
declare function registerProcessor(name: string, processor: unknown): void;

class AppAudioProcessor extends AudioWorkletProcessor {
  private readonly player = new PcmPlayer();
  private source: MessagePort | undefined;
  private stopped = false;

  constructor() {
    super();
    this.port.onmessage = ({ data }: MessageEvent<unknown>) => {
      if (data === 'stop') {
        this.stop();
      } else if (data instanceof MessagePort && !this.source) {
        this.source = data;
        data.onmessage = ({ data: chunk }: MessageEvent<unknown>) => {
          if (isAppAudioChunk(chunk)) {
            this.player.push(chunk);
          }
        };
      }
    };
  }

  process(_inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    const [left, right] = outputs[0] ?? [];
    if (left) {
      this.player.pull(left, right ?? new Float32Array(left.length));
    }
    return !this.stopped;
  }

  private stop(): void {
    this.stopped = true;
    this.source?.close();
    this.port.postMessage(this.player.stats);
  }
}

registerProcessor(PROCESSOR, AppAudioProcessor);
