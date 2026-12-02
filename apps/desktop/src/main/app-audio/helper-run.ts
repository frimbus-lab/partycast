// One run of the capture helper (ADR 0027), supervised: its output is read as untrusted
// frames (frames.ts); it must say hello within `START_TIMEOUT_MS`, then send something
// at least every `STALL_TIMEOUT_MS`, in the one format version 1 has, and never sound
// faster than real time by more than `FLOOD_ALLOWANCE_FRAMES`. Anything else stops it
// with a reason. Stopping closes its input, which asks it to exit, and kills it if it
// has not after `STOP_GRACE_MS`.

import type { AppAudioFailure } from '../../shared/app-audio';
import { APP_AUDIO_CHANNELS, APP_AUDIO_SAMPLE_RATE } from '../../shared/app-audio';
import { FrameError, FrameReader, type HelperFrame } from './frames';

export const START_TIMEOUT_MS = 5_000;
export const STALL_TIMEOUT_MS = 3_000;
export const STOP_GRACE_MS = 2_000;
/** A second of sound ahead of the wall clock, for scheduling jitter. */
export const FLOOD_ALLOWANCE_FRAMES = APP_AUDIO_SAMPLE_RATE;
const FORMAT_S16LE = 1;
const BYTES_PER_FRAME = APP_AUDIO_CHANNELS * 2;

/** The helper process, as `child_process` gives it. */
export interface HelperChild {
  onOutput(listener: (chunk: Uint8Array) => void): void;
  /** Once, when the process has exited, or could not start. */
  onExit(listener: () => void): void;
  /** Closes its standard input: the helper's signal to stop. */
  closeInput(): void;
  kill(): void;
}

export interface Timers {
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(timer: unknown): void;
}

export interface HelperRunPorts {
  spawn(): HelperChild;
  readonly timers: Timers;
  now(): number;
}

/** What a run reports; after `failed` or `exited`, nothing more. */
export interface HelperRunEvents {
  running(pid: number): void;
  audio(position: number, flags: number, pcm: Uint8Array): void;
  /** It failed, or stopped by itself: `reason` says why. */
  failed(reason: AppAudioFailure): void;
}

export class HelperRun {
  private readonly child: HelperChild;
  private readonly reader = new FrameReader();
  private timer: unknown;
  private state: 'starting' | 'running' | 'over' = 'starting';
  private reported: AppAudioFailure | undefined;
  private runningSince = 0;
  private framesReceived = 0;

  constructor(
    private readonly ports: HelperRunPorts,
    private readonly events: HelperRunEvents,
  ) {
    this.child = ports.spawn();
    this.child.onOutput((chunk) => this.read(chunk));
    this.child.onExit(() => this.exited());
    this.watch(START_TIMEOUT_MS);
  }

  /** When it said hello, on the ports' clock; 0 before. */
  get since(): number {
    return this.runningSince;
  }

  /** Asks the helper to stop, and kills it if it does not; reports nothing more. */
  stop(): void {
    if (this.state === 'over') {
      return;
    }
    this.state = 'over';
    this.ports.timers.clearTimeout(this.timer);
    this.child.closeInput();
    const kill = this.ports.timers.setTimeout(() => this.child.kill(), STOP_GRACE_MS);
    this.child.onExit(() => this.ports.timers.clearTimeout(kill));
  }

  /** Whether the run is over; a method, since handling a frame can end it. */
  private ended(): boolean {
    return this.state === 'over';
  }

  private read(chunk: Uint8Array): void {
    if (this.state === 'over') {
      return;
    }
    try {
      for (const frame of this.reader.push(chunk)) {
        this.handle(frame);
        if (this.ended()) {
          return;
        }
      }
    } catch (error) {
      if (!(error instanceof FrameError)) {
        throw error;
      }
      this.fail('protocol');
    }
  }

  private handle(frame: HelperFrame): void {
    if (frame.kind === 'failure') {
      // It exits next; the reason it gave is the one that counts.
      this.reported = frame.failure;
      return;
    }
    if (this.state === 'starting') {
      this.hello(frame);
      return;
    }
    this.watch(STALL_TIMEOUT_MS);
    if (frame.kind === 'audio') {
      this.audio(frame.position, frame.flags, frame.pcm);
    } else if (frame.kind === 'hello') {
      this.fail('protocol');
    }
  }

  private hello(frame: HelperFrame): void {
    const valid =
      frame.kind === 'hello' &&
      frame.sampleRate === APP_AUDIO_SAMPLE_RATE &&
      frame.channels === APP_AUDIO_CHANNELS &&
      frame.format === FORMAT_S16LE;
    if (!valid) {
      this.fail('protocol');
      return;
    }
    this.state = 'running';
    this.runningSince = this.ports.now();
    this.watch(STALL_TIMEOUT_MS);
    this.events.running(frame.pid);
  }

  private audio(position: number, flags: number, pcm: Uint8Array): void {
    this.framesReceived += pcm.length / BYTES_PER_FRAME;
    const elapsed = ((this.ports.now() - this.runningSince) / 1000) * APP_AUDIO_SAMPLE_RATE;
    if (this.framesReceived > elapsed + FLOOD_ALLOWANCE_FRAMES) {
      this.fail('protocol');
      return;
    }
    this.events.audio(position, flags, pcm);
  }

  /** Restarts the timer that fails the run as stalled when nothing comes for `ms`. */
  private watch(ms: number): void {
    this.ports.timers.clearTimeout(this.timer);
    this.timer = this.ports.timers.setTimeout(() => this.fail('stalled'), ms);
  }

  private exited(): void {
    if (this.state !== 'over') {
      this.fail(this.reported ?? 'crashed', false);
    }
  }

  /** Ends the run with `reason`, stopping the helper if it still runs. */
  private fail(reason: AppAudioFailure, stillRunning = true): void {
    if (stillRunning) {
      this.stop();
    } else {
      this.state = 'over';
      this.ports.timers.clearTimeout(this.timer);
    }
    this.events.failed(reason);
  }
}
