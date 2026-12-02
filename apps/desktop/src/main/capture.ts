// Screen sharing through Electron (ADR 0008): the picker is a window of the
// main process's own, modal over the app; only what the person chooses there is captured,
// and system audio only on Windows, where Electron can capture it; a window's own sound
// comes from the capture helper instead (app-audio/, ADR 0027). Covered by the e2e suite.

import { join } from 'node:path';

import {
  BrowserWindow,
  desktopCapturer,
  type IpcMainInvokeEvent,
  ipcMain,
  type Session,
} from 'electron';

import { type CaptureSource, PickerChannel, type PickerRequest } from '../shared/capture';
import type { PickerProgress } from '../shared/share-progress';
import { CaptureGate } from './capture/gate';
import { type PickerEvents, type PickerPorts, ScreenPicker } from './capture/picker';
import { originOf } from './policy';

const THUMBNAIL = { width: 320, height: 180 };
/** A picker whose page never says it is ready is shown anyway after this long. */
const SHOW_TIMEOUT_MS = 5_000;
/** Listing can stall when the system cannot capture (seen on X servers); then nothing is offered. */
const LIST_TIMEOUT_MS = 10_000;

export interface ScreenCaptureOptions {
  readonly session: Session;
  readonly trustedOrigin: string;
  /** The picker page, next to the app's own. */
  readonly pickerUrl: string;
  /** The window the picker is modal over. */
  readonly parent: () => BrowserWindow | undefined;
  readonly look: PickerPorts['look'];
  readonly quality: PickerPorts['quality'];
  /** A window's own sound: whether it can be offered, and the service a choice arms. */
  readonly appAudio: Pick<PickerPorts, 'appAudio' | 'appChoice'>;
  /** Tells the main window that the share it is starting was called off (ADR 0036). */
  readonly abandoned: PickerPorts['abandoned'];
  /** Shortens `START_TIMEOUT_MS`, for the end-to-end tests of unpackaged builds. */
  readonly startTimeoutMs?: number;
}

/** Starts answering screen capture requests; returns the gate and the picker. */
export function startScreenCapture(options: ScreenCaptureOptions) {
  const gate = new CaptureGate(() => Date.now());
  const window = new PickerWindow(options);
  const picker = new ScreenPicker(
    {
      sources: listSources,
      look: options.look,
      systemAudio: process.platform === 'win32',
      ...options.appAudio,
      quality: options.quality,
      window,
      abandoned: options.abandoned,
      timers: { setTimeout, clearTimeout: (timer) => clearTimeout(timer as NodeJS.Timeout) },
      ...(options.startTimeoutMs ? { startTimeoutMs: options.startTimeoutMs } : {}),
    },
    gate,
  );
  options.session.setDisplayMediaRequestHandler((request, callback) => {
    const choice = originOf(request.securityOrigin) === options.trustedOrigin && gate.take();
    if (!choice) {
      callback(null);
      return;
    }
    callback({ video: choice.source, ...(choice.audio ? { audio: 'loopback' as const } : {}) });
  });
  return { gate, picker };
}

/** The screens and windows to share, PartyCast's own windows left out; none in time, none. */
async function listSources(): Promise<CaptureSource[]> {
  const own = new Set(BrowserWindow.getAllWindows().map((window) => window.getMediaSourceId()));
  let timer: NodeJS.Timeout | undefined;
  const stalled = new Promise<[]>((resolve) => {
    timer = setTimeout(() => {
      console.error('Listing the screens and windows to share timed out');
      resolve([]);
    }, LIST_TIMEOUT_MS);
  });
  const listed = desktopCapturer.getSources({
    types: ['screen', 'window'],
    thumbnailSize: THUMBNAIL,
    fetchWindowIcons: true,
  });
  const sources = await Promise.race([listed, stalled]).finally(() => clearTimeout(timer));
  return sources
    .filter((source) => !own.has(source.id))
    .map((source) => ({
      id: source.id,
      name: source.name,
      kind: source.id.startsWith('screen:') ? 'screen' : 'window',
      thumbnail: source.thumbnail.isEmpty() ? '' : source.thumbnail.toDataURL(),
      icon: source.appIcon && !source.appIcon.isEmpty() ? source.appIcon.toDataURL() : '',
    }));
}

/**
 * The picker window; its IPC answers that window alone, never the app's. One is open at a
 * time, for one pick; its page's answers go to that pick's events, and closing it from
 * here sends no `closed` event, since the picker already knows.
 */
class PickerWindow {
  private current:
    | { window: BrowserWindow; request: PickerRequest; events: PickerEvents }
    | undefined;

  constructor(private readonly options: ScreenCaptureOptions) {
    ipcMain.handle(PickerChannel.request, (event) => this.own(event).request);
    ipcMain.handle(PickerChannel.choose, (event, choice: unknown) => {
      this.own(event).events.choose(choice);
    });
    ipcMain.handle(PickerChannel.again, async (event) => {
      const current = this.own(event);
      const request = await current.events.again();
      if (request) {
        current.request = request;
      }
      return request;
    });
  }

  open(request: PickerRequest, events: PickerEvents): void {
    const window = this.create(request);
    const current = { window, request, events };
    this.current = current;
    window.once('closed', () => {
      if (this.current === current) {
        this.current = undefined;
        events.closed();
      }
    });
  }

  progress(progress: PickerProgress): void {
    const window = this.current?.window;
    if (window && !window.isDestroyed()) {
      window.webContents.send(PickerChannel.progress, progress);
    }
  }

  close(): void {
    const window = this.current?.window;
    this.current = undefined;
    if (window && !window.isDestroyed()) {
      window.close();
    }
  }

  private create(request: PickerRequest): BrowserWindow {
    const parent = this.options.parent();
    const window = new BrowserWindow({
      ...(parent ? { parent, modal: true } : {}),
      width: 1120,
      height: 720,
      minWidth: 720,
      minHeight: 520,
      show: false,
      minimizable: false,
      maximizable: false,
      backgroundColor: request.theme.colors.background.app,
      webPreferences: {
        preload: join(import.meta.dirname, '../preload/picker.cjs'),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
      },
    });
    window.setMenuBarVisibility(false);
    showWhenReady(window);
    window.loadURL(this.options.pickerUrl).catch((error: unknown) => {
      if (!window.isDestroyed()) {
        console.error('Failed to load the share picker', error);
        window.close();
      }
    });
    return window;
  }

  private own(event: IpcMainInvokeEvent) {
    const { current } = this;
    const url = event.senderFrame?.url;
    if (
      !current ||
      event.sender !== current.window.webContents ||
      !url ||
      originOf(url) !== this.options.trustedOrigin
    ) {
      throw new Error('Not the share picker');
    }
    return current;
  }
}

/**
 * Shows the picker once its page is ready, or after `SHOW_TIMEOUT_MS` if it never says so;
 * one whose page crashed can never answer, so it closes, which answers `null`.
 */
function showWhenReady(window: BrowserWindow): void {
  const shown = setTimeout(() => !window.isDestroyed() && window.show(), SHOW_TIMEOUT_MS);
  window.once('ready-to-show', () => {
    clearTimeout(shown);
    window.show();
  });
  window.once('closed', () => clearTimeout(shown));
  window.webContents.once('render-process-gone', () => window.close());
}
