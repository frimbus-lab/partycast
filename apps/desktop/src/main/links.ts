// Opening links from messages (ADR 0008). The renderer is untrusted, so the main process
// accepts only a URL the message formatting itself produces, then hands it to the system
// browser: the app window never navigates. Pure apart from its ports, so it is tested
// without Electron; `ipc.ts` passes `shell.openExternal` and a native dialog.

import { hasInternationalHost, openableLink } from '../shared/link';

/** Links opened in any minute, at most; and at least this long between two. */
export const OPENS_PER_MINUTE = 10;
export const OPEN_INTERVAL_MS = 1_000;
const MINUTE_MS = 60_000;

/**
 * Limits how often links open, so a compromised renderer cannot flood the system browser
 * or the confirmation dialog: one a second, ten a minute.
 */
export class OpenThrottle {
  private opened: number[] = [];

  constructor(private readonly now: () => number) {}

  /** Whether a link may open now; if so, it counts. */
  take(): boolean {
    const now = this.now();
    this.opened = this.opened.filter((at) => now - at < MINUTE_MS);
    const last = this.opened.at(-1);
    if (
      this.opened.length >= OPENS_PER_MINUTE ||
      (last !== undefined && now - last < OPEN_INTERVAL_MS)
    ) {
      return false;
    }
    this.opened.push(now);
    return true;
  }
}

export interface LinkPorts {
  /**
   * Whether the user still wants to open `url`, whose host is internationalized: its text
   * may imitate another site, so the dialog shows the Punycode host.
   */
  confirm(url: URL): Promise<boolean>;
  /** Opens `url` in the system browser. */
  open(url: string): Promise<void>;
  readonly throttle: Pick<OpenThrottle, 'take'>;
}

/**
 * Opens `url` if the formatting could have produced it and the throttle allows; resolves
 * whether it did.
 */
export async function openExternalLink(url: unknown, ports: LinkPorts): Promise<boolean> {
  const target = typeof url === 'string' ? openableLink(url) : undefined;
  if (!target || !ports.throttle.take()) {
    return false;
  }
  try {
    if (hasInternationalHost(target) && !(await ports.confirm(target))) {
      return false;
    }
    await ports.open(target.href);
    return true;
  } catch (error) {
    console.error('Could not open a link', error);
    return false;
  }
}
