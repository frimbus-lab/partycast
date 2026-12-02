// The app-audio service (service.ts) on Electron and Node.js: the helper executable,
// spawned with nothing but the chosen window's handle and this process's id; and the
// sound's channel, a MessageChannelMain whose other end goes to the app's window, where
// the preload script hands it on to the page, which passes it to its AudioWorklet. Sound
// so reaches the audio thread without a hop through the window's main thread (ADR 0027).
// Covered by the e2e suite and, on Windows, by the owner's manual test.

import { existsSync } from 'node:fs';
import { release } from 'node:os';
import { join } from 'node:path';

import { app, type BrowserWindow, MessageChannelMain } from 'electron';
import { IpcChannel } from '../../shared/api';
import { APP_AUDIO_PORT_MESSAGE, type AppAudioStatus } from '../../shared/app-audio';
import { spawnHelper } from './helper-process';
import type { HelperRunPorts } from './helper-run';
import { type AppAudioChannel, AppAudioService } from './service';
import { helperUnavailable, type Platform } from './support';

const HELPER = process.platform === 'win32' ? 'partycast-capture.exe' : 'partycast-capture';

/**
 * The helper: beside the app's resources when packaged; in development, the workspace's
 * debug build, or `PARTYCAST_CAPTURE_HELPER`, which packaged builds ignore.
 */
export function helperPath(): string {
  if (app.isPackaged) {
    return join(process.resourcesPath, HELPER);
  }
  return (
    process.env.PARTYCAST_CAPTURE_HELPER ?? join(app.getAppPath(), '../../target/debug', HELPER)
  );
}

export function platform(): Platform {
  return {
    platform: process.platform,
    release: release(),
    helperInstalled: existsSync(helperPath()),
  };
}

function helperPorts(window: string): HelperRunPorts {
  return {
    spawn: () => spawnHelper(helperPath(), ['--window', window, '--app-pid', String(process.pid)]),
    timers: { setTimeout, clearTimeout: (timer) => clearTimeout(timer as NodeJS.Timeout) },
    now: () => Date.now(),
  };
}

/** A channel whose far end goes to `window`'s page. */
function channelTo(window: BrowserWindow | undefined): AppAudioChannel {
  const { port1, port2 } = new MessageChannelMain();
  window?.webContents.postMessage(APP_AUDIO_PORT_MESSAGE, null, [port2]);
  port1.start();
  return {
    post: (chunk) => port1.postMessage(chunk),
    onClose: (listener) => port1.once('close', listener),
    close: () => port1.close(),
  };
}

/** The service for the main window, stopped when the app quits (and, by index.ts, when the window's page crashes). */
export function startAppAudio(mainWindow: () => BrowserWindow | undefined): AppAudioService {
  const service = new AppAudioService({
    unavailable: () => helperUnavailable(platform()),
    helper: helperPorts,
    channel: () => channelTo(mainWindow()),
    status: (status: AppAudioStatus) =>
      mainWindow()?.webContents.send(IpcChannel.appAudioStatus, status),
    now: () => Date.now(),
    log: (message) => console.info(message),
  });
  app.on('will-quit', () => service.close());
  return service;
}
