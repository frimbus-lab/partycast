// The secure window (ADR 0033): the only place the twelve words are shown or typed. Its own
// in-memory session partition and origin (`app://phrase`), so it never shares a renderer
// process with the main window or with server content; no network at all; a preload that
// offers only its views and replies; no developer tools in packaged builds; no
// navigation, new windows, permissions, downloads or spellchecker; protected from screen
// capture where the platform offers it. Closing it destroys its renderer process, which
// held the words, and every flow closes it when it ends.

import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import {
  BrowserWindow,
  type IpcMainEvent,
  type IpcMainInvokeEvent,
  ipcMain,
  type Session,
  session as sessions,
} from 'electron';

import {
  type PhraseReply,
  type PhraseView,
  PhraseWindowChannel,
  type PhraseWindowLook,
  parsePhraseReply,
} from '../../shared/phrase-window';
import { originOf } from '../policy';
import type { PhraseScreens } from './steps';
import {
  isPhraseRequestAllowed,
  PHRASE_CONTENT_SECURITY_POLICY,
  PHRASE_ORIGIN,
  PHRASE_PAGE,
  PHRASE_PARTITION,
  phraseFile,
} from './window-policy';

export interface SecureWindowOptions {
  /** The built renderer's directory. */
  readonly rendererDir: string;
  /** The dev server the page loads from in development; `undefined` when packaged. */
  readonly devServer: string | undefined;
  readonly packaged: boolean;
  readonly iconPath: string | undefined;
  readonly look: () => PhraseWindowLook;
}

const CANCEL: PhraseReply = { action: 'cancel' };

export class SecureWindow implements PhraseScreens {
  private window: BrowserWindow | undefined;
  private view: PhraseView | undefined;
  private answer: ((reply: PhraseReply) => void) | undefined;
  /** The person closed the window: the flow ends without opening it again. */
  private dismissed = false;
  private readonly session: Session;

  constructor(private readonly options: SecureWindowOptions) {
    this.session = sessions.fromPartition(PHRASE_PARTITION, { cache: false });
    secureSession(this.session, options);
    ipcMain.handle(PhraseWindowChannel.look, (event) => {
      this.assertOwn(event);
      return options.look();
    });
    ipcMain.on(PhraseWindowChannel.ready, (event) => {
      if (this.isOwn(event) && this.view) {
        event.sender.send(PhraseWindowChannel.view, this.view);
      }
    });
    ipcMain.handle(PhraseWindowChannel.reply, (event, value: unknown) => {
      this.assertOwn(event);
      const reply = parsePhraseReply(value);
      const answer = this.answer;
      if (reply && answer) {
        this.answer = undefined;
        answer(reply);
      }
    });
  }

  show(view: PhraseView): Promise<PhraseReply> {
    if (this.dismissed) {
      return Promise.resolve(CANCEL);
    }
    this.display(view);
    return new Promise((resolve) => {
      this.answer = resolve;
    });
  }

  display(view: PhraseView): void {
    if (this.dismissed) {
      return;
    }
    this.settle();
    this.view = view;
    const window = this.open();
    window.webContents.send(PhraseWindowChannel.view, view);
  }

  /** Whether `window` is the secure window, which hears none of the app's messages. */
  owns(window: BrowserWindow): boolean {
    return window === this.window;
  }

  focus(): void {
    if (this.window && !this.window.isDestroyed()) {
      this.window.show();
      this.window.focus();
    }
  }

  /** Ends the flow's use of the window: closes it, and opens afresh for the next flow. */
  close(): void {
    this.dismiss();
    this.dismissed = false;
  }

  private dismiss(): void {
    const window = this.window;
    this.window = undefined;
    this.dismissed = true;
    this.view = undefined;
    this.settle();
    if (window && !window.isDestroyed()) {
      window.destroy();
    }
    this.session.clearStorageData().catch(() => undefined);
  }

  /** Whatever waited for a reply gets `cancel`. */
  private settle(): void {
    const answer = this.answer;
    this.answer = undefined;
    answer?.(CANCEL);
  }

  private open(): BrowserWindow {
    if (this.window && !this.window.isDestroyed()) {
      return this.window;
    }
    const window = new BrowserWindow(this.windowOptions());
    this.window = window;
    window.setContentProtection(true);
    window.setMenu(null);
    window.once('ready-to-show', () => window.show());
    window.on('closed', () => {
      if (this.window === window) {
        this.dismiss();
      }
    });
    window.webContents.once('render-process-gone', () => this.dismiss());
    const url = this.options.devServer
      ? new URL('phrase.html', this.options.devServer).href
      : PHRASE_PAGE;
    window.loadURL(url).catch((error: unknown) => {
      if (!window.isDestroyed()) {
        console.error('Could not load the secure window', error instanceof Error ? error.name : '');
      }
    });
    return window;
  }

  private windowOptions(): Electron.BrowserWindowConstructorOptions {
    const { theme } = this.options.look();
    return {
      width: 640,
      height: 720,
      minWidth: 480,
      minHeight: 560,
      show: false,
      center: true,
      title: 'PartyCast',
      backgroundColor: theme.colors.background.app,
      ...(this.options.iconPath ? { icon: this.options.iconPath } : {}),
      webPreferences: {
        preload: join(import.meta.dirname, '../preload/phrase.cjs'),
        session: this.session,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        spellcheck: false,
        devTools: !this.options.packaged,
        navigateOnDragDrop: false,
      },
    };
  }

  private isOwn(event: IpcMainEvent | IpcMainInvokeEvent): boolean {
    const url = event.senderFrame?.url;
    const window = this.window;
    const own =
      window !== undefined && !window.isDestroyed() && event.sender === window.webContents;
    const origin = this.options.devServer ? originOf(this.options.devServer) : PHRASE_ORIGIN;
    return own && url !== undefined && originOf(url) === origin;
  }

  private assertOwn(event: IpcMainInvokeEvent): void {
    if (!this.isOwn(event)) {
      throw new Error('Not the secure window');
    }
  }
}

/** Its partition: its own files only, no network, no permission, download or spellcheck. */
function secureSession(session: Session, options: SecureWindowOptions): void {
  session.protocol.handle('app', async (request) => {
    const target = phraseFile(options.rendererDir, request.url);
    if (!target) {
      return new Response('Not found', { status: 404 });
    }
    try {
      const headers = {
        'Content-Type': target.contentType,
        'Content-Security-Policy': PHRASE_CONTENT_SECURITY_POLICY,
      };
      return new Response(await readFile(target.file), { headers });
    } catch {
      return new Response('Not found', { status: 404 });
    }
  });
  session.webRequest.onBeforeRequest((details, callback) => {
    callback({ cancel: !isPhraseRequestAllowed(details.url, options.devServer) });
  });
  session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  session.setPermissionCheckHandler(() => false);
  session.setSpellCheckerEnabled(false);
  session.on('will-download', (event) => event.preventDefault());
}
