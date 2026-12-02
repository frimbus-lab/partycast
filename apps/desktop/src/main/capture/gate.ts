// The capture gate of ADR 0008: screen capture needs the person's choice in
// the main process's own picker. Electron asks for `display-capture` both for
// `getDisplayMedia()`, before its display-media handler runs, and for the legacy
// `getUserMedia({ chromeMediaSource: 'desktop' })`, which names a source itself. So a
// choice grants exactly one `display-capture` permission, and then one display-media
// answer with the chosen source, within a few seconds; anything else is denied.
//
// What remains: the permission request does not say which source it is for, so while a
// choice waits, a compromised page could spend its one permission on the legacy call
// with another source (audio only if audio was chosen). It cannot capture without the
// person choosing to share just then, nor more than once; and the share they asked for
// then fails, because the permission is spent.

/** How long a choice made in the picker lets the app start capturing. */
export const CHOICE_TTL_MS = 10_000;

/** What the person chose: Electron's source, and whether to share audio with it. */
export interface CaptureChoice {
  readonly source: { readonly id: string; readonly name: string };
  readonly audio: boolean;
}

interface Pending {
  readonly choice: CaptureChoice;
  readonly at: number;
  /** The one `display-capture` permission the choice allows was granted. */
  granted: boolean;
}

export class CaptureGate {
  private pending: Pending | undefined;
  /** The choice the last display-media answer carried, until the next choice or clear. */
  private taken: CaptureChoice | undefined;

  constructor(private readonly now: () => number) {}

  /** The person chose a source in the picker; it replaces any earlier choice. */
  allow(choice: CaptureChoice): void {
    this.pending = { choice, at: this.now(), granted: false };
    this.taken = undefined;
  }

  /** Whether a choice is waiting to be captured, for permission checks. */
  waiting(): boolean {
    return this.fresh() !== undefined;
  }

  /**
   * Grants the one `display-capture` permission request the choice allows, for the media
   * it names: audio only when the person chose to share audio.
   */
  grant(mediaTypes: readonly string[]): boolean {
    const pending = this.fresh();
    const audio = mediaTypes.includes('audio');
    if (!pending || pending.granted || (audio && !pending.choice.audio)) {
      return false;
    }
    pending.granted = true;
    return true;
  }

  /** Forgets a waiting choice, as when the share it was for is cancelled. */
  clear(): void {
    this.pending = undefined;
    this.taken = undefined;
  }

  /** Takes the choice, for the display-media request that follows the permission. */
  take(): CaptureChoice | undefined {
    const pending = this.fresh();
    this.pending = undefined;
    this.taken = pending?.granted ? pending.choice : undefined;
    return this.taken;
  }

  /** Whether `choice` was captured: its display-media request was answered (ADR 0036). */
  took(choice: CaptureChoice): boolean {
    return this.taken === choice;
  }

  private fresh(): Pending | undefined {
    const { pending } = this;
    if (pending && this.now() - pending.at > CHOICE_TTL_MS) {
      this.pending = undefined;
      return undefined;
    }
    return pending;
  }
}
