// Runs tasks one at a time, in the order they were given, so concurrent changes to a
// file in the profile never read a stale state or share a temporary file. A failed task
// does not stop the ones after it.

export class Serial {
  private queue: Promise<unknown> = Promise.resolve();

  run<T>(task: () => Promise<T>): Promise<T> {
    const next = this.queue.then(task);
    this.queue = next.catch(() => undefined);
    return next;
  }
}
