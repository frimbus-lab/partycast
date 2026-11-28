// The small window that shows updating at launch, before the main window opens (ADR
// 0014): "Checking for updates…", "Downloading 42%", "Installing…". Its IPC answers that
// window alone. Covered by the e2e suite.

import { join } from 'node:path';

import { BrowserWindow, type IpcMainInvokeEvent, ipcMain } from 'electron';

import { UpdaterWindowChannel, type UpdaterWindowRequest } from '../../shared/updater-window';
import type { UpdateStatus } from '../../shared/updates';
import { originOf } from '../policy';

export interface UpdaterWindowOptions {
  readonly url: string;
  readonly trustedOrigin: string;
  readonly iconPath: string | undefined;
  /** The language, theme and status to draw. */
  readonly request: () => UpdaterWindowRequest;
  /** The person chose "Open now". */
  readonly skip: () => void;
}

export class UpdaterWindow {
  private window: BrowserWindow | undefined;

  constructor(private readonly options: UpdaterWindowOptions) {
    ipcMain.handle(UpdaterWindowChannel.request, (event) => {
      this.assertOwn(event);
      return options.request();
    });
    ipcMain.handle(UpdaterWindowChannel.skip, (event) => {
      this.assertOwn(event);
      options.skip();
    });
  }

  open(): void {
    const window = this.create();
    this.window = window;
    window.once('ready-to-show', () => window.show());
    window.webContents.once('render-process-gone', () => window.destroy());
    window.loadURL(this.options.url).catch((error: unknown) => {
      if (!window.isDestroyed()) {
        console.error('Failed to load the updater window', error);
      }
    });
  }

  private create(): BrowserWindow {
    const { theme } = this.options.request();
    return new BrowserWindow({
      width: 320,
      height: 360,
      resizable: false,
      maximizable: false,
      fullscreenable: false,
      frame: false,
      show: false,
      center: true,
      title: 'PartyCast',
      backgroundColor: theme.colors.background.app,
      ...(this.options.iconPath ? { icon: this.options.iconPath } : {}),
      webPreferences: {
        preload: join(import.meta.dirname, '../preload/updater.cjs'),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
      },
    });
  }

  /** Shows the window the status now. */
  send(status: UpdateStatus): void {
    const window = this.window;
    if (window && !window.isDestroyed()) {
      window.webContents.send(UpdaterWindowChannel.status, status);
    }
  }

  focus(): void {
    if (this.window && !this.window.isDestroyed()) {
      this.window.show();
      this.window.focus();
    }
  }

  close(): void {
    if (this.window && !this.window.isDestroyed()) {
      this.window.destroy();
    }
    this.window = undefined;
  }

  private assertOwn(event: IpcMainInvokeEvent): void {
    const url = event.senderFrame?.url;
    const own =
      this.window && !this.window.isDestroyed() && event.sender === this.window.webContents;
    if (!own || !url || originOf(url) !== this.options.trustedOrigin) {
      throw new Error('Not the updater window');
    }
  }
}
