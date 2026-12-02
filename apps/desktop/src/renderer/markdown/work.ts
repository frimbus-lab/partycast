// The parser's work, counted in steps, so its tests can state that it is linear exactly
// rather than time it (properties.test.ts), as the reference parser's `work.rs` does.
// Every loop of the parser counts its iterations here, and every scan or copy of text
// its length; a loop added to the parser must do the same. Counting is an addition.

let steps = 0;

/** Counts `amount` steps of work: loop iterations, or units of text scanned or copied. */
export function countWork(amount: number): void {
  steps += amount;
}

/** What `run` returns, and the steps it counted. */
export function countedWork<T>(run: () => T): { readonly result: T; readonly steps: number } {
  steps = 0;
  const result = run();
  return { result, steps };
}
