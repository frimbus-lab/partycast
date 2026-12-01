// The capture helper's side of its output (docs/spec/capture.md), for tests: frames as
// crates/capture-sidecar writes them, and a child process the test drives by hand.

import type { HelperChild, HelperRunPorts } from '../app-audio/helper-run';

const HEADER_LEN = 8;

function frame(kind: number, payload: Uint8Array): Uint8Array {
  const out = new Uint8Array(HEADER_LEN + payload.length);
  out.set([0x50, 0x43, 1, kind]);
  new DataView(out.buffer).setUint32(4, payload.length, true);
  out.set(payload, HEADER_LEN);
  return out;
}

export const helperFrames = {
  hello(pid = 4242, format = { sampleRate: 48_000, channels: 2, format: 1 }): Uint8Array {
    const payload = new Uint8Array(12);
    const view = new DataView(payload.buffer);
    view.setUint32(0, format.sampleRate, true);
    view.setUint16(4, format.channels, true);
    view.setUint16(6, format.format, true);
    view.setUint32(8, pid, true);
    return frame(1, payload);
  },
  /** `frames` sample frames of stereo 16-bit silence-but-one, at `position`. */
  audio(position: number, frames: number, flags = 0): Uint8Array {
    const payload = new Uint8Array(12 + frames * 4);
    const view = new DataView(payload.buffer);
    view.setBigUint64(0, BigInt(position), true);
    view.setUint32(8, flags, true);
    payload.fill(1, 12);
    return frame(2, payload);
  },
  heartbeat: (): Uint8Array => frame(3, new Uint8Array(0)),
  /** A failure by its code in docs/spec/capture.md. */
  failure(code: number): Uint8Array {
    const payload = new Uint8Array(2);
    new DataView(payload.buffer).setUint16(0, code, true);
    return frame(4, payload);
  },
};

/** A helper process the test speaks for. */
export class FakeHelper implements HelperChild {
  private readonly outputs: ((chunk: Uint8Array) => void)[] = [];
  private readonly exits: (() => void)[] = [];
  inputClosed = false;
  killed = false;
  exited = false;

  onOutput(listener: (chunk: Uint8Array) => void): void {
    this.outputs.push(listener);
  }

  onExit(listener: () => void): void {
    if (this.exited) {
      listener();
    } else {
      this.exits.push(listener);
    }
  }

  closeInput(): void {
    this.inputClosed = true;
  }

  kill(): void {
    this.killed = true;
    this.exit();
  }

  send(...chunks: Uint8Array[]): void {
    for (const chunk of chunks) {
      for (const listener of this.outputs) {
        listener(chunk);
      }
    }
  }

  exit(): void {
    if (!this.exited) {
      this.exited = true;
      for (const listener of this.exits.splice(0)) {
        listener();
      }
    }
  }
}

/** Ports whose every spawn is a new `FakeHelper`, on the (fake) global timers. */
export function fakeHelperPorts(): HelperRunPorts & { readonly spawned: FakeHelper[] } {
  const spawned: FakeHelper[] = [];
  return {
    spawned,
    spawn: () => {
      const helper = new FakeHelper();
      spawned.push(helper);
      return helper;
    },
    timers: {
      setTimeout: (callback, ms) => setTimeout(callback, ms),
      clearTimeout: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>),
    },
    now: () => Date.now(),
  };
}
