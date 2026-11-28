import { appendFileSync } from 'node:fs';
import type { Reporter, Suite } from '@playwright/test/reporter';

// Keeps a test that passed only on retry visible instead of green. When the run has a
// GitHub job summary, it lists the flaky tests there. When PARTYCAST_E2E_OUTCOMES names
// a file, every test that ran appends one JSON line, `{"test", "outcome"}`, which
// scripts/flaky-tests.mjs aggregates for `mise run e2e:stress` and the nightly flake hunt
// (.github/workflows/flake-hunt.yml). Appending lets one file collect several runs.
export default class OutcomesReporter implements Reporter {
  private root: Suite | undefined;

  onBegin(_config: unknown, suite: Suite): void {
    this.root = suite;
  }

  onEnd(): void {
    const outcomes = (this.root?.allTests() ?? [])
      .map((test) => ({
        test: test.titlePath().filter(Boolean).join(' › '),
        outcome: test.outcome(),
      }))
      .filter(({ outcome }) => outcome !== 'skipped');
    const file = process.env.PARTYCAST_E2E_OUTCOMES;
    if (file) {
      appendFileSync(file, outcomes.map((line) => `${JSON.stringify(line)}\n`).join(''));
    }
    const flaky = outcomes.filter(({ outcome }) => outcome === 'flaky').map(({ test }) => test);
    const summary = process.env.GITHUB_STEP_SUMMARY;
    if (summary && flaky.length > 0) {
      const list = [...new Set(flaky)].map((test) => `- \`${test}\``).join('\n');
      appendFileSync(
        summary,
        `### Flaky end-to-end tests\n\nThese failed, then passed on retry:\n\n${list}\n\n`,
      );
    }
  }

  printsToStdio(): boolean {
    return false;
  }
}
