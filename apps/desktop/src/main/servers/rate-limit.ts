// A sliding-window limit on renderer requests that make the main process contact a server.

export class RateLimit {
  private readonly times: number[] = [];

  /** Allows `limit` calls in any `windowMs`; `now` returns milliseconds. */
  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
    private readonly now: () => number = Date.now,
  ) {}

  /** Counts a call and says whether it is within the limit. Refused calls are not counted. */
  take(): boolean {
    const now = this.now();
    while (this.times.length > 0 && (this.times[0] ?? now) <= now - this.windowMs) {
      this.times.shift();
    }
    if (this.times.length >= this.limit) {
      return false;
    }
    this.times.push(now);
    return true;
  }
}
