// Asking the person what to share, in the main process's own picker window: the app's
// window is untrusted (ADR 0008), so it can ask for the picker but never choose. Only a
// source the picker listed may be chosen, with audio only where it was offered; the
// quality chosen is remembered for next time.

import type {
  CaptureAudio,
  CaptureSource,
  PickerRequest,
  PickOptions,
  PickResult,
  ShareQuality,
} from '../../shared/capture';
import { isPickerChoice } from '../../shared/capture';
import type { CaptureGate } from './gate';

export interface PickerPorts {
  /** The screens and windows that can be shared now, with thumbnails. */
  sources(): Promise<readonly CaptureSource[]>;
  /** The language and look the picker shows. */
  look(): Pick<PickerRequest, 'locale' | 'theme' | 'appearance'>;
  /** Whether the system can capture its audio with a screen. */
  readonly systemAudio: boolean;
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
  }

  private async ask(options: PickOptions): Promise<PickResult> {
    this.cancelled = false;
    const sources = await this.ports.sources();
    if (sources.length === 0) {
      return { ok: false, reason: 'unavailable' };
    }
    const audio = this.audio(options);
    const quality = this.ports.quality.last();
    const answer = await this.ports.show({ ...this.ports.look(), sources, audio, quality });
    const choice = isPickerChoice(answer) ? answer : undefined;
    const source = choice && sources.find((candidate) => candidate.id === choice.sourceId);
    if (!choice || !source || this.cancelled) {
      return { ok: false, reason: 'cancelled' };
    }
    const withAudio = audio === 'available' && choice.audio;
    this.gate.allow({ source: { id: source.id, name: source.name }, audio: withAudio });
    if (choice.quality !== quality) {
      this.ports.quality.remember(choice.quality);
    }
    return { ok: true, audio: withAudio, quality: choice.quality };
  }

  private audio({ audio }: PickOptions): CaptureAudio {
    if (!this.ports.systemAudio) {
      return 'unsupported';
    }
    return audio ? 'available' : 'notAllowed';
  }
}
