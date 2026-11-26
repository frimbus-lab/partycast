// A token bucket: up to `burst` at once, then one every `intervalMs`.

export class TokenBucket {
  private tokens: number;
  private filledAt: number;

  constructor(
    private readonly burst: number,
    private readonly intervalMs: number,
    private readonly now: () => number,
  ) {
    this.tokens = burst;
    this.filledAt = now();
  }

  /** Whether one may go now; if so, it is counted. */
  take(): boolean {
    const now = this.now();
    const earned = Math.floor((now - this.filledAt) / this.intervalMs);
    if (earned > 0) {
      this.tokens = Math.min(this.burst, this.tokens + earned);
      this.filledAt = this.tokens === this.burst ? now : this.filledAt + earned * this.intervalMs;
    }
    if (this.tokens === 0) {
      return false;
    }
    this.tokens -= 1;
    return true;
  }
}
