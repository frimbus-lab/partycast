// The app's one main window, created once and kept while the app runs (ADR 0014): closing
// it hides it in the tray unless the person chose otherwise or no tray could bring it
// back (tray/policy.ts); a second launch, a link, a notification, the dock or the tray
// shows it again. Covered by the e2e suite.

import { join } from 'node:path';

import { app, BrowserWindow, type BrowserWindowConstructorOptions } from 'electron';

import type { WindowChrome } from '../shared/window-chrome';
import { type CloseContext, closeAction } from './tray/policy';
import { frameOptions } from './window-chrome';

export interface MainWindowOptions {
  readonly rendererUrl: string;
  /** What decides whether closing hides the window or quits, asked at each close. */
  readonly closeContext: () => CloseContext;
  /** Quits the app, leaving voice before the window goes. */
  readonly quit: () => void;
}

export class MainWindow {
  private window: BrowserWindow | undefined;

  constructor(private readonly options: MainWindowOptions) {}

  /** The window, while it exists. */
  get(): BrowserWindow | undefined {
    return this.window && !this.window.isDestroyed() ? this.window : undefined;
  }

  /** Shows the window, restored and focused, from wherever it was. */
  show(): void {
    const window = this.get();
    if (!window) {
      return;
    }
    if (window.isMinimized()) {
      window.restore();
    }
    window.show();
    window.focus();
  }

  create(chrome: WindowChrome): BrowserWindow {
    const window = new BrowserWindow(windowOptions(chrome));
    this.window = window;
    // Its shortcuts still work (window-chrome.ts).
    window.setMenuBarVisibility(false);
    window.once('ready-to-show', () => window.show());
    window.on('close', (event) => this.closing(window, event));
    // In the log, which is all that is left to tell a crashed page from a closed window.
    window.webContents.on('render-process-gone', (_event, details) => {
      console.error('The window’s page is gone', details);
    });
    this.load(window);
    return window;
  }

  /** Hides the window, or quits through `app.quit()` so voice is left before it goes. */
  private closing(window: BrowserWindow, event: Electron.Event): void {
    const action = closeAction(this.options.closeContext());
    console.info(`The window is closing: ${action}`);
    if (action !== 'close') {
      event.preventDefault();
    }
    if (action === 'hide') {
      window.hide();
    } else if (action === 'quit') {
      this.options.quit();
    }
  }

  private load(window: BrowserWindow): void {
    // Rejects with ERR_ABORTED if the user quits while loading; nothing to report then.
    window.loadURL(this.options.rendererUrl).catch((error: unknown) => {
      if (!window.isDestroyed()) {
        console.error('Failed to load the renderer', error);
      }
    });
  }
}

function windowOptions(chrome: WindowChrome): BrowserWindowConstructorOptions {
  return {
    width: 1280,
    height: 800,
    // The rail, the channels and a conversation that still reads well; narrower windows
    // move the member list over the conversation (renderer/shell/members-panel.ts).
    minWidth: 900,
    minHeight: 600,
    show: false,
    title: 'PartyCast',
    ...frameOptions(process.platform, chrome),
    ...windowIcon(),
    webPreferences: {
      preload: join(import.meta.dirname, '../preload/index.cjs'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      // Hidden in the tray, the app still keeps its connections, voice and notifications.
      backgroundThrottling: false,
    },
  };
}

/** The app icon file: the window's on Linux, and the tray's everywhere. */
export function appIconPath(): string {
  return app.isPackaged
    ? join(process.resourcesPath, 'icon.png')
    : join(import.meta.dirname, '../../build/icon.png');
}

/** Linux takes the window icon from the window; Windows and macOS from the executable. */
function windowIcon(): { icon?: string } {
  return process.platform === 'linux' ? { icon: appIconPath() } : {};
}
