// Connection attempts across every server go through one gate, so waking from sleep or
// getting the network back with many servers joined never opens them all at once.

/** Attempts in flight at the same time, across servers. */
export const MAX_CONCURRENT_ATTEMPTS = 2;

export class AttemptGate {
  private active = 0;
  private readonly waiting: (() => void)[] = [];

  constructor(private readonly limit = MAX_CONCURRENT_ATTEMPTS) {}

  /** Resolves once a slot is free, with the function that frees it; calling it twice is safe. */
  acquire(): Promise<() => void> {
    return new Promise((resolve) => {
      const grant = () => {
        this.active += 1;
        resolve(this.releaser());
      };
      if (this.active < this.limit) {
        grant();
      } else {
        this.waiting.push(grant);
      }
    });
  }

  private releaser(): () => void {
    let released = false;
    return () => {
      if (released) {
        return;
      }
      released = true;
      this.active -= 1;
      this.waiting.shift()?.();
    };
  }
}
