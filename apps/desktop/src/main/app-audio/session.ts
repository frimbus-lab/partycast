// The sound of one share (ADR 0027): helper runs, one after another, and the restart
// policy. A helper that crashed or stalled after running at least `RESTART_AFTER_MS` is
// started again once, for the same window; any other failure, or a second one, ends the
// sound, and the share goes on without it. Restarted sound starts over on the port
// (a discontinuity), so the player starts its buffer afresh.

import {
  type AppAudioChunk,
  type AppAudioFailure,
  type AppAudioStatus,
  FLAG_DISCONTINUITY,
} from '../../shared/app-audio';
import { HelperRun, type HelperRunPorts } from './helper-run';

export const RESTART_AFTER_MS = 10_000;
export const MAX_RESTARTS = 1;
const RESTARTABLE: ReadonlySet<AppAudioFailure> = new Set(['crashed', 'stalled']);

/** Where a session's sound and status go. */
export interface AppAudioSink {
  status(status: AppAudioStatus): void;
  chunk(chunk: AppAudioChunk): void;
}

export class AppAudioSession {
  private run: HelperRun | undefined;
  private restarts = 0;
  private fresh = false;
  private over = false;

  constructor(
    private readonly ports: HelperRunPorts,
    private readonly sink: AppAudioSink,
    private readonly log: (message: string) => void = () => undefined,
  ) {
    this.start();
  }

  /** Stops the helper; reports nothing more. */
  stop(): void {
    this.over = true;
    this.run?.stop();
    this.run = undefined;
  }

  get stopped(): boolean {
    return this.over;
  }

  private start(): void {
    this.fresh = true;
    const run: HelperRun = new HelperRun(this.ports, {
      running: (pid) => {
        this.log(`Capturing the sound of process ${pid}`);
        this.sink.status({ state: 'running' });
      },
      audio: (position, flags, pcm) => this.audio(position, flags, pcm),
      failed: (reason) => this.failed(run, reason),
    });
    this.run = run;
  }

  private audio(position: number, flags: number, pcm: Uint8Array): void {
    const marked = this.fresh ? flags | FLAG_DISCONTINUITY : flags;
    this.fresh = false;
    this.sink.chunk({ position, flags: marked, pcm });
  }

  private failed(run: HelperRun, reason: AppAudioFailure): void {
    if (this.over || run !== this.run) {
      return;
    }
    const ranLongEnough = run.since > 0 && this.ports.now() - run.since >= RESTART_AFTER_MS;
    if (RESTARTABLE.has(reason) && ranLongEnough && this.restarts < MAX_RESTARTS) {
      this.restarts += 1;
      this.log(`The capture helper ${reason}; starting it again`);
      this.start();
      return;
    }
    this.log(`The capture helper stopped: ${reason}`);
    this.over = true;
    this.run = undefined;
    this.sink.status({ state: 'failed', reason });
  }
}
