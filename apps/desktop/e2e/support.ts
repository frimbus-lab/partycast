// Shared by the end-to-end suites: each test launches the production build with its own
// temporary profile, so no test touches a real one.

import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import {
  type ElectronApplication,
  _electron as electron,
  expect,
  type Page,
  test,
} from '@playwright/test';

export const MAIN = join(import.meta.dirname, '../out/main/index.js');

export function temporaryProfile(): Promise<string> {
  return mkdtemp(join(tmpdir(), 'partycast-e2e-'));
}

/**
 * Removes a profile; an app that died a moment ago may still have a child process writing
 * into it, so removal tries again for a little while rather than failing on ENOTEMPTY.
 */
export function removeProfile(profile: string): Promise<void> {
  return rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}

/**
 * Runs `run` against the app on `profile`, closing the app afterwards. When `run` fails,
 * the test's report gets how the app's process ended, if it did (a crash shows as a
 * signal, a quit as an exit code), and the main process's log, which the profile holds
 * and which goes with it.
 */
export async function withApp<T>(
  profile: string,
  run: (page: Page, app: ElectronApplication) => Promise<T>,
  extraArgs: readonly string[] = [],
): Promise<T> {
  const app = await electron.launch({ args: [MAIN, `--user-data-dir=${profile}`, ...extraArgs] });
  const ended = new Promise<string>((resolve) =>
    app.process().once('exit', (code, signal) => resolve(`exited: code ${code}, signal ${signal}`)),
  );
  try {
    return await run(await app.firstWindow(), app);
  } catch (error) {
    // A page that closed because the app ended may say so before the process has exited.
    const running = new Promise<string>((resolve) => setTimeout(resolve, 2_000, 'running'));
    await reportApp(profile, await Promise.race([ended, running]));
    throw error;
  } finally {
    await app.close();
  }
}

/**
 * Writes how the app ended and its main log to `app.log` in the test's output, which CI
 * keeps with the test results, and attaches it to the report.
 */
async function reportApp(profile: string, ended: string): Promise<void> {
  const log = await readFile(join(profile, 'logs', 'main.log'), 'utf8').catch(() => '(no log)');
  try {
    const path = test.info().outputPath('app.log');
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, `The app's process: ${ended}\n\n${log}`);
    await test.info().attach('app', { path, contentType: 'text/plain' });
  } catch (error) {
    console.error('Could not keep the app log', error);
  }
}

/**
 * Answers every native message box the main process shows with button `response` (0 is
 * Join or Forget, 1 is Cancel), recording each message, so tests can drive confirmations.
 */
export async function answerDialogs(app: ElectronApplication, response: number): Promise<void> {
  await app.evaluate(({ dialog }, response) => {
    const asked: string[] = [];
    Object.assign(globalThis, { askedDialogs: asked });
    dialog.showMessageBox = (async (...args: unknown[]) => {
      const options = args.at(-1) as { message: string; detail?: string };
      asked.push(`${options.message}\n${options.detail ?? ''}`);
      return { response, checkboxChecked: false };
    }) as typeof dialog.showMessageBox;
  }, response);
}

/** The messages of the dialogs answered since `answerDialogs`. */
export function askedDialogs(app: ElectronApplication): Promise<string[]> {
  return app.evaluate(() => (globalThis as { askedDialogs?: string[] }).askedDialogs ?? []);
}

/** Whether `url` is reachable from the renderer, and which CSP directive blocked it, if any. */
export function probe(page: Page, url: string) {
  return page.evaluate(async (url) => {
    let violated: string | undefined;
    const listener = (event: SecurityPolicyViolationEvent) => {
      violated = event.effectiveDirective;
    };
    document.addEventListener('securitypolicyviolation', listener);
    const outcome = await fetch(url).then(
      () => 'reached',
      () => 'blocked',
    );
    await new Promise((resolve) => setTimeout(resolve, 100));
    document.removeEventListener('securitypolicyviolation', listener);
    return { outcome, violated };
  }, url);
}

/** Whether a WebSocket to `url` opens from the renderer. */
export function probeSocket(page: Page, url: string) {
  return page.evaluate(
    (url) =>
      new Promise<string>((resolve) => {
        const socket = new WebSocket(url);
        socket.onopen = () => {
          resolve('opened');
          socket.close();
        };
        socket.onerror = () => resolve('blocked');
      }),
    url,
  );
}

/** Answers the next open-file dialogs with `path`, as if the person picked that file. */
export function pickFile(app: ElectronApplication, path: string): Promise<void> {
  return app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = (async () => ({
      canceled: false,
      filePaths: [path],
    })) as typeof dialog.showOpenDialog;
  }, path);
}

/** A picture made for the tests (`e2e/fixtures/pictures`). */
export const picturePath = (name: string) => join(import.meta.dirname, 'fixtures/pictures', name);

/**
 * Opens a text channel from the sidebar. A server opens its first channel, which a new
 * server's `welcome` channel is (ADR 0024), so tests about `general` open it first.
 */
export async function openChannel(page: Page, name: string): Promise<void> {
  const channels = page.getByRole('navigation', { name: 'Text channels' });
  await channels.getByRole('button', { name }).click();
  await expect(page.getByRole('textbox', { name: `Message #${name}` })).toBeVisible();
}
