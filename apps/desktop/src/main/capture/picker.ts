// Asking the person what to share, in the main process's own picker window: the app's
// window is untrusted (ADR 0008), so it can ask for the picker but never choose. Only a
// source the picker listed may be chosen, with a sound only where it was offered for that
// source (a window's own sound arms the app-audio service for that window, ADR 0027);
// anything else shares no sound, never more. The quality chosen is remembered.
//
// After Go live the picker stays open until the share is live (ADR 0036):
//
//   idle → listing → choosing → starting → live (closed) | failed
//   failed → listing → choosing (choosing again: a new choice, a new single grant)
//   any → closed, by the person, the app, the main window going, or a timeout
//
// The app's window reports how the share went (`settled`), once, while it is starting; a
// live report counts only once the gate answered the display-media request of this very
// choice. A failure clears the gate and the application sound's choice, so nothing the
// person chose stays usable while the picker shows why; choosing again arms a new grant.

import type { ShareAbandoned } from '../../shared/api';
import type { AppAudioSupport, ShareAudio } from '../../shared/app-audio';
import type {
  CaptureAudio,
  CaptureSource,
  PickerRequest,
  PickOptions,
  PickResult,
  ShareQuality,
} from '../../shared/capture';
import { isPickerChoice, soundsFor } from '../../shared/capture';
import {
  canChooseAgain,
  type PickerProgress,
  type ShareFailure,
  type ShareSettled,
} from '../../shared/share-progress';
import type { AppAudioChoice } from '../app-audio/service';
import { windowHandle } from '../app-audio/support';
import type { CaptureChoice, CaptureGate } from './gate';

/**
 * How long a share may take to start before the picker gives up on it: longer than
 * LiveKit's own limits (10 s for the server to accept a track, 15 s for a connection), so
 * a working app always reports first, even on a slow machine starting a 1080p60 encode.
 */
export const START_TIMEOUT_MS = 30_000;

/** What the picker window's page can say; each event is ignored once its pick is over. */
export interface PickerEvents {
  /** The person's untrusted answer: a choice, or `null` to share nothing or stop. */
  choose(answer: unknown): void;
  /** After a failure, choosing again: what to show, or `null` if that cannot be. */
  again(): Promise<PickerRequest | null>;
  /** The window closed, by the person or because its page crashed. */
  closed(): void;
}

export interface PickerPorts {
  /** The screens and windows that can be shared now, with thumbnails. */
  sources(): Promise<readonly CaptureSource[]>;
  /** The language and look the picker shows. */
  look(): Pick<PickerRequest, 'locale' | 'theme' | 'appearance'>;
  /** Whether the system can capture its audio with a screen. */
  readonly systemAudio: boolean;
  /** Whether a window's own sound can be shared, given whether the server allows audio. */
  appAudio(audioAllowed: boolean): AppAudioSupport;
  /** Readies, or forgets, the window's sound the app may open next (app-audio/service.ts). */
  readonly appChoice: { arm(choice: AppAudioChoice): void; disarm(): void };
  /** The stream quality chosen last, and remembering a new choice, in the settings. */
  readonly quality: { last(): ShareQuality; remember(quality: ShareQuality): void };
  /** The picker window: opened once a pick, told the progress, closed without an event. */
  readonly window: {
    open(request: PickerRequest, events: PickerEvents): void;
    progress(progress: PickerProgress): void;
    close(): void;
  };
  /** Tells the app's window that the share it is starting was called off. */
  abandoned(reason: ShareAbandoned): void;
  readonly timers: {
    setTimeout(run: () => void, ms: number): unknown;
    clearTimeout(timer: unknown): void;
  };
  /** `START_TIMEOUT_MS`, unless a test shortens it. */
  readonly startTimeoutMs?: number;
}

/** One pick, from the app's ask until the picker closes; `answer` resolves its pending call. */
interface Asking {
  readonly options: PickOptions;
  answer: (result: PickResult) => void;
}

type Offered = Pick<PickerRequest, 'audio' | 'appAudio'>;

type PickerState =
  | { readonly phase: 'idle' }
  | { readonly phase: 'listing'; readonly asking: Asking }
  | {
      readonly phase: 'choosing';
      readonly asking: Asking;
      readonly sources: readonly CaptureSource[];
      readonly offered: Offered;
      readonly quality: ShareQuality;
    }
  | {
      readonly phase: 'starting';
      readonly asking: Asking;
      readonly choice: CaptureChoice;
      readonly timer: unknown;
    }
  | { readonly phase: 'failed'; readonly asking: Asking; readonly reason: ShareFailure };

const CANCELLED: PickResult = { ok: false, reason: 'cancelled' };

export class ScreenPicker {
  private state: PickerState = { phase: 'idle' };

  constructor(
    private readonly ports: PickerPorts,
    private readonly gate: CaptureGate,
  ) {}

  /** Where the picker is, for tests and logs. */
  get phase(): PickerState['phase'] {
    return this.state.phase;
  }

  /**
   * Shows the picker, unless one is open; resolves with the person's choice, which opens
   * the gate for it, as they press Go live; the picker then shows the share starting.
   */
  pick(options: PickOptions): Promise<PickResult> {
    if (this.state.phase !== 'idle') {
      return Promise.resolve({ ok: false, reason: 'busy' });
    }
    return new Promise((answer) => {
      const asking = { options, answer };
      void this.list(asking).then((request) => {
        if (request) {
          this.ports.window.open(request, this.events(asking));
        }
      });
    });
  }

  /**
   * How the share started from the choice went, from the app's window, while it starts.
   * Live closes the picker; a failure shows why, and resolves with what the person does
   * next: a new choice, or none. Resolves `null` when no share of this pick was starting,
   * or a live share was never captured: the picker could not show anything for it.
   */
  settled(result: ShareSettled): Promise<PickResult | null> {
    const { state } = this;
    if (state.phase !== 'starting' || (result.ok && !this.gate.took(state.choice))) {
      return Promise.resolve(null);
    }
    this.ports.timers.clearTimeout(state.timer);
    if (result.ok) {
      this.ports.window.progress({ state: 'live' });
      this.end();
      return Promise.resolve(null);
    }
    this.forget();
    this.state = { phase: 'failed', asking: state.asking, reason: result.reason };
    this.ports.window.progress({ state: 'failed', reason: result.reason });
    return new Promise((answer) => {
      state.asking.answer = answer;
    });
  }

  /**
   * The share the picker was for is no longer wanted (the person stopped it, left voice,
   * or the main window went): closes the picker and forgets any choice made in it.
   */
  cancel(): void {
    const { state } = this;
    if (state.phase === 'starting') {
      this.ports.timers.clearTimeout(state.timer);
    }
    this.forget();
    this.end();
    if (state.phase !== 'idle') {
      state.asking.answer(CANCELLED);
    }
  }

  /** Lists what can be shared, for a new pick or choosing again: what the picker shows. */
  private async list(asking: Asking): Promise<PickerRequest | undefined> {
    this.state = { phase: 'listing', asking };
    const sources = await this.ports.sources().catch((error: unknown) => {
      console.error('Could not list the screens and windows to share', error);
      return [];
    });
    if (!this.current(asking, 'listing')) {
      asking.answer(CANCELLED);
      return undefined;
    }
    if (sources.length === 0) {
      this.end();
      asking.answer({ ok: false, reason: 'unavailable' });
      return undefined;
    }
    const { options } = asking;
    const offered = { audio: this.audio(options), appAudio: this.ports.appAudio(options.audio) };
    const quality = this.ports.quality.last();
    this.state = { phase: 'choosing', asking, sources, offered, quality };
    return { ...this.ports.look(), sources, ...offered, quality };
  }

  /** The window's events for `asking`'s pick, which do nothing once it is over. */
  private events(asking: Asking): PickerEvents {
    return {
      choose: (answer) => this.answered(asking, answer),
      again: () => this.again(asking),
      closed: () => this.answered(asking, null),
    };
  }

  private answered(asking: Asking, answer: unknown): void {
    const { state } = this;
    if (state.phase === 'idle' || state.asking !== asking) {
      return;
    }
    if (state.phase === 'choosing' && answer !== null) {
      this.chosen(state, answer);
    } else if (answer === null) {
      this.closedByPerson();
    }
  }

  /** Go live: a choice the picker offered opens the gate and starts the share; else none. */
  private chosen(state: Extract<PickerState, { phase: 'choosing' }>, answer: unknown): void {
    const choice = isPickerChoice(answer) ? answer : undefined;
    const source = choice && state.sources.find((candidate) => candidate.id === choice.sourceId);
    if (!choice || !source) {
      this.cancel();
      return;
    }
    const allowed = this.allow(source, choice.audio, state.offered);
    if (choice.quality !== state.quality) {
      this.ports.quality.remember(choice.quality);
    }
    const timeoutMs = this.ports.startTimeoutMs ?? START_TIMEOUT_MS;
    const timer = this.ports.timers.setTimeout(() => this.timedOut(state.asking), timeoutMs);
    this.state = { phase: 'starting', asking: state.asking, choice: allowed.choice, timer };
    this.ports.window.progress({ state: 'starting' });
    state.asking.answer({
      ok: true,
      audio: allowed.audio,
      quality: choice.quality,
      ...(allowed.audio === 'app' ? { app: source.name } : {}),
    });
  }

  /** Cancel, Escape or the window closed: a share starting is called off too. */
  private closedByPerson(): void {
    const starting = this.state.phase === 'starting';
    this.cancel();
    if (starting) {
      this.ports.abandoned('cancelled');
    }
  }

  private timedOut(asking: Asking): void {
    if (this.current(asking, 'starting')) {
      console.warn('The share did not report starting in time; the picker closed');
      this.cancel();
      this.ports.abandoned('timeout');
    }
  }

  /** Choosing again after a failure that allows it: the sources are listed anew. */
  private async again(asking: Asking): Promise<PickerRequest | null> {
    const { state } = this;
    if (state.phase !== 'failed' || state.asking !== asking || !canChooseAgain(state.reason)) {
      return null;
    }
    return (await this.list(asking)) ?? null;
  }

  /** Whether `asking`'s pick is still the one at `phase`. */
  private current(asking: Asking, phase: PickerState['phase']): boolean {
    const { state } = this;
    return state.phase === phase && state.phase !== 'idle' && state.asking === asking;
  }

  /** Forgets any choice: the gate's grant and the application sound's. */
  private forget(): void {
    this.gate.clear();
    this.ports.appChoice.disarm();
  }

  /** Back to idle, closing the window; its `closed` event then finds nothing to do. */
  private end(): void {
    this.state = { phase: 'idle' };
    this.ports.window.close();
  }

  /** Opens the gate for the source with the sound asked for, if it was offered; else none. */
  private allow(source: CaptureSource, asked: ShareAudio, offered: Offered) {
    const handle = windowHandle(source.id);
    const valid = soundsFor(source.kind, offered).includes(asked) && (asked !== 'app' || handle);
    const audio = valid ? asked : 'none';
    const choice = { source: { id: source.id, name: source.name }, audio: audio === 'system' };
    this.gate.allow(choice);
    if (audio === 'app' && handle) {
      this.ports.appChoice.arm({ window: handle, name: source.name });
    } else {
      this.ports.appChoice.disarm();
    }
    return { audio, choice };
  }

  private audio({ audio }: PickOptions): CaptureAudio {
    if (!this.ports.systemAudio) {
      return 'unsupported';
    }
    return audio ? 'available' : 'notAllowed';
  }
}
