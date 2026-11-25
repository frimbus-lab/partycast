// Seeds for `build` and `buildList`. Each call draws from `baseSeed + n`, where `n`
// counts calls within the current test, so builds differ from each other and a test
// replays exactly with `FC_SEED=<baseSeed>`.

/** `FC_SEED`, or a fixed seed under Stryker, which needs repeatable test names and results. */
export function seedFromEnv(env: NodeJS.ProcessEnv): number | undefined {
  const text = env.FC_SEED ?? (env.STRYKER_MUTATOR_WORKER === undefined ? '' : '0');
  if (text === '') {
    return undefined;
  }
  const seed = Number(text);
  if (!Number.isSafeInteger(seed)) {
    throw new RangeError(`FC_SEED must be an integer, not ${JSON.stringify(text)}`);
  }
  return seed;
}

/** The seed every fast-check run uses, when one is configured. */
export const configuredSeed = seedFromEnv(process.env);

/** First seed of each test's sequence of builds. */
export const baseSeed = configuredSeed ?? Math.floor(Math.random() * 2 ** 31);

let counter = 0;

/** The next seed in the current test's sequence. */
export function nextSeed(): number {
  const seed = (baseSeed + counter) | 0;
  counter += 1;
  return seed;
}

/** Restarts the sequence; `vitest-setup` calls this before every test. */
export function resetSeeds(): void {
  counter = 0;
}
