#!/usr/bin/env node
// Sorts the outcomes of repeated test runs into flaky and failing tests, for
// `mise run e2e:stress` and the nightly flake hunt (.github/workflows/flake-hunt.yml).
// An outcome file holds one JSON line per test run, `{"test", "outcome"}`, with
// Playwright's outcomes: expected (passed), flaky (passed on retry) or unexpected
// (failed). apps/desktop/e2e/outcomes-reporter.ts writes them; `junit` converts nextest's.
//
// Usage:
//   node scripts/flaky-tests.mjs summarize [--json <out>] <outcomes.jsonl>...
//     Prints a Markdown report. --json writes the flaky tests as
//     [{"test", "runs", "failed"}] for scripts/flaky-issues.sh. Exits 0 when every
//     test passed every run, 1 when a test is flaky, and 2 when a test failed every run.
//   node scripts/flaky-tests.mjs junit <junit.xml>
//     Prints one outcome line per test case of a cargo-nextest JUnit report.

import { readFileSync, writeFileSync } from 'node:fs';

const usage =
  'usage: node scripts/flaky-tests.mjs summarize [--json <out>] <file>... | junit <file>';

function tally(files) {
  const tests = new Map();
  for (const file of files) {
    for (const line of readFileSync(file, 'utf8').split('\n').filter(Boolean)) {
      const { test, outcome } = JSON.parse(line);
      const entry = tests.get(test) ?? { test, runs: 0, failed: 0, retried: 0 };
      entry.runs += 1;
      if (outcome === 'unexpected') entry.failed += 1;
      if (outcome === 'flaky') entry.retried += 1;
      tests.set(test, entry);
    }
  }
  return [...tests.values()].map((entry) => ({ ...entry, verdict: verdict(entry) }));
}

function verdict({ runs, failed, retried }) {
  if (failed === runs) return 'failing';
  return failed > 0 || retried > 0 ? 'flaky' : 'stable';
}

function report(results) {
  const runs = results.reduce((sum, { runs }) => sum + runs, 0);
  const unstable = results.filter(({ verdict }) => verdict !== 'stable');
  const count = (kind) => unstable.filter(({ verdict }) => verdict === kind).length;
  const lines = [
    `${results.length} ${results.length === 1 ? 'test' : 'tests'}, ${runs} runs: ${count('flaky')} flaky, ${count('failing')} failing every run.`,
  ];
  if (unstable.length > 0) {
    lines.push(
      '',
      '| Test | Runs | Failed | Passed on retry | Verdict |',
      '| --- | --- | --- | --- | --- |',
    );
    for (const { test, runs, failed, retried, verdict } of unstable) {
      lines.push(`| \`${test}\` | ${runs} | ${failed} | ${retried} | ${verdict} |`);
    }
  }
  return `${lines.join('\n')}\n`;
}

function summarize(args) {
  const jsonAt = args.indexOf('--json');
  const out = jsonAt >= 0 ? args[jsonAt + 1] : undefined;
  const files = jsonAt >= 0 ? args.toSpliced(jsonAt, 2) : args;
  if (files.length === 0 || (jsonAt >= 0 && !out)) throw new Error(usage);
  const results = tally(files);
  process.stdout.write(report(results));
  const flaky = results.filter(({ verdict }) => verdict === 'flaky');
  if (out) {
    const issues = flaky.map(({ test, runs, failed, retried }) => ({
      test,
      runs,
      failed: failed + retried,
    }));
    writeFileSync(out, `${JSON.stringify(issues, null, 2)}\n`);
  }
  if (results.some(({ verdict }) => verdict === 'failing')) return 2;
  return flaky.length > 0 ? 1 : 0;
}

const entities = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decodeXml = (text) => text.replace(/&(amp|lt|gt|quot|apos);/g, (_, name) => entities[name]);
const attribute = (attributes, name) =>
  decodeXml(attributes.match(new RegExp(`\\b${name}="([^"]*)"`))?.[1] ?? '');

function junit([file]) {
  if (!file) throw new Error(usage);
  const xml = readFileSync(file, 'utf8');
  for (const [, attributes, body = ''] of xml.matchAll(
    /<testcase\b([^>]*?)(?:\/>|>([\s\S]*?)<\/testcase>)/g,
  )) {
    if (/<skipped\b/.test(body)) continue;
    const test = `${attribute(attributes, 'classname')} › ${attribute(attributes, 'name')}`;
    const outcome = /<(failure|error)\b/.test(body) ? 'unexpected' : 'expected';
    process.stdout.write(`${JSON.stringify({ test, outcome })}\n`);
  }
  return 0;
}

const [command, ...args] = process.argv.slice(2);
const commands = { summarize, junit };
try {
  if (!commands[command]) throw new Error(usage);
  process.exitCode = commands[command](args);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 3;
}
