// Asking the person what to share, in the main process's own picker window: the app's
// window is untrusted (ADR 0008), so it can ask for the picker but never choose. Only a
// source the picker listed may be chosen, with a sound only where it was offered for that
// source (a window's own sound arms the app-audio service for that window, ADR 0027);
// anything else shares no sound, never more. The quality chosen is remembered.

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
import type { AppAudioChoice } from '../app-audio/service';
import { windowHandle } from '../app-audio/support';
import type { CaptureGate } from './gate';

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
  /** Shows the picker; resolves with its untrusted answer, or `null` once it closes. */
  show(request: PickerRequest): Promise<unknown>;
  /** Closes the picker, if it is open, as if the person cancelled. */
  close(): void;
}

export class ScreenPicker {
  private open = false;
  /** `cancel` came while this pick was listing or showing. */
  private cancelled = false;

  constructor(
    private readonly ports: PickerPorts,
    private readonly gate: CaptureGate,
  ) {}

  /** Shows the picker, unless one is open; a choice opens the gate for it. */
  async pick(options: PickOptions): Promise<PickResult> {
    if (this.open) {
      return { ok: false, reason: 'busy' };
    }
    this.open = true;
    try {
      return await this.ask(options);
    } finally {
      this.open = false;
    }
  }

  /**
   * The share the picker was for is no longer wanted (the person stopped it, or left
   * voice): closes the picker and forgets any choice made in it.
   */
  cancel(): void {
    this.cancelled = true;
    this.ports.close();
    this.gate.clear();
    this.ports.appChoice.disarm();
  }

  private async ask(options: PickOptions): Promise<PickResult> {
    this.cancelled = false;
    const sources = await this.ports.sources();
    if (sources.length === 0) {
      return { ok: false, reason: 'unavailable' };
    }
    const offered = { audio: this.audio(options), appAudio: this.ports.appAudio(options.audio) };
    const quality = this.ports.quality.last();
    const answer = await this.ports.show({ ...this.ports.look(), sources, ...offered, quality });
    const choice = isPickerChoice(answer) ? answer : undefined;
    const source = choice && sources.find((candidate) => candidate.id === choice.sourceId);
    if (!choice || !source || this.cancelled) {
      return { ok: false, reason: 'cancelled' };
    }
    const audio = this.allow(source, choice.audio, offered);
    if (choice.quality !== quality) {
      this.ports.quality.remember(choice.quality);
    }
    return {
      ok: true,
      audio,
      quality: choice.quality,
      ...(audio === 'app' ? { app: source.name } : {}),
    };
  }

  /** Opens the gate for the source with the sound asked for, if it was offered; else none. */
  private allow(
    source: CaptureSource,
    asked: ShareAudio,
    offered: Pick<PickerRequest, 'audio' | 'appAudio'>,
  ): ShareAudio {
    const handle = windowHandle(source.id);
    const valid = soundsFor(source.kind, offered).includes(asked) && (asked !== 'app' || handle);
    const audio = valid ? asked : 'none';
    this.gate.allow({ source: { id: source.id, name: source.name }, audio: audio === 'system' });
    if (audio === 'app' && handle) {
      this.ports.appChoice.arm({ window: handle, name: source.name });
    } else {
      this.ports.appChoice.disarm();
    }
    return audio;
  }

  private audio({ audio }: PickOptions): CaptureAudio {
    if (!this.ports.systemAudio) {
      return 'unsupported';
    }
    return audio ? 'available' : 'notAllowed';
  }
}
