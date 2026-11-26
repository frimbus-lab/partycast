// The listener set behind every small external store in the renderer: views subscribe
// through `useSyncExternalStore`, and the store tells them when it changed.

export class Listeners<Args extends unknown[] = []> {
  private readonly listeners = new Set<(...args: Args) => void>();

  /** Adds `listener`; the returned function removes it. */
  readonly add = (listener: (...args: Args) => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  emit(...args: Args): void {
    for (const listener of this.listeners) {
      listener(...args);
    }
  }
}
