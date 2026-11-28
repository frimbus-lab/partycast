// Work in progress that lives only in the renderer's memory and that no other store
// knows of, such as joining a server from an invitation: a restart to update must not
// throw it away (ADR 0014). Views hold it while the work is open.

import { Listeners } from './listeners';

export class PendingWork {
  private holds = 0;
  private readonly listeners = new Listeners();

  readonly subscribe = this.listeners.add;

  readonly held = (): boolean => this.holds > 0;

  /** Marks work in progress until the returned function is called, once. */
  hold(): () => void {
    this.holds += 1;
    this.listeners.emit();
    let released = false;
    return () => {
      if (!released) {
        released = true;
        this.holds -= 1;
        this.listeners.emit();
      }
    };
  }
}
