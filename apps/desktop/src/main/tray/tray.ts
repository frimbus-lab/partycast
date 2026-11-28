// The tray icon, through Electron (ADR 0014): the notification area on Windows, the menu
// bar on macOS, a StatusNotifier item on Linux. Its icon gets a red dot and its tooltip
// names what is live while the microphone, the screen or the camera is (ADR 0008).
// Covered by the e2e suite.

import { Menu, type MenuItemConstructorOptions, nativeImage, Tray } from 'electron';

import type { Locale } from '../../shared/locale';
import type { MediaActivity, UpdateStatus } from '../../shared/updates';
import { asTemplate, withLiveDot } from './icon';
import { isLive, type TrayAction, type TrayItem, trayMenu, trayTooltip } from './policy';

/** Points: the icon is drawn at this size, with a 2× version for dense screens. */
const TRAY_SIZE: Partial<Record<NodeJS.Platform, number>> = { darwin: 16, win32: 16 };
const LINUX_TRAY_SIZE = 24;

export interface TrayPorts {
  readonly iconPath: string;
  readonly locale: () => Locale;
  readonly activity: () => MediaActivity;
  readonly update: () => UpdateStatus;
  readonly act: (action: TrayAction) => void;
  /** Unpackaged builds let the e2e suite reach the menu through `globalThis`. */
  readonly exposeForTests: boolean;
}

export class AppTray {
  private readonly tray: Tray;
  private readonly images: { idle: Electron.NativeImage; live: Electron.NativeImage };
  private items: readonly TrayItem[] = [];

  constructor(private readonly ports: TrayPorts) {
    this.images = trayImages(ports.iconPath);
    this.tray = new Tray(this.images.idle);
    // Windows and Linux: a click opens the window; macOS shows the menu, as is usual there.
    this.tray.on('click', () => ports.act('open'));
    this.refresh();
    if (ports.exposeForTests) {
      Object.assign(globalThis, { partycastTray: this.testHandle() });
    }
  }

  /** Redraws the icon, tooltip and menu from the live media, the update and the language. */
  refresh(): void {
    const { locale, activity, update } = this.ports;
    const media = activity();
    this.tray.setImage(isLive(media) ? this.images.live : this.images.idle);
    this.tray.setToolTip(trayTooltip(locale(), media, update()));
    this.items = trayMenu(locale(), media, update());
    this.tray.setContextMenu(Menu.buildFromTemplate(this.items.map((item) => this.toMenu(item))));
  }

  destroy(): void {
    this.tray.destroy();
  }

  private toMenu(item: TrayItem): MenuItemConstructorOptions {
    if (item.kind === 'separator') {
      return { type: 'separator' };
    }
    const { id, label, checked, enabled } = item;
    return {
      id,
      label,
      ...(checked === undefined ? {} : { type: 'checkbox', checked }),
      ...(enabled === undefined ? {} : { enabled }),
      click: () => this.ports.act(id),
    };
  }

  private testHandle() {
    return {
      items: () => this.items,
      tooltip: () => trayTooltip(this.ports.locale(), this.ports.activity(), this.ports.update()),
      live: () => isLive(this.ports.activity()),
      click: (action: TrayAction) => this.ports.act(action),
    };
  }
}

/** The app icon at tray size, and the same with the live dot. */
function trayImages(iconPath: string) {
  const source = nativeImage.createFromPath(iconPath);
  const size = TRAY_SIZE[process.platform] ?? LINUX_TRAY_SIZE;
  const dense = process.platform === 'linux' ? [] : [2];
  const build = (paint: (bitmap: Uint8Array, pixels: number) => Uint8Array) => {
    const image = nativeImage.createEmpty();
    for (const scaleFactor of [1, ...dense]) {
      const pixels = size * scaleFactor;
      const scaled = source.resize({ width: pixels, height: pixels, quality: 'best' });
      const bitmap = paint(new Uint8Array(scaled.toBitmap()), pixels);
      const raw = Buffer.from(bitmap.buffer, bitmap.byteOffset, bitmap.byteLength);
      const png = nativeImage.createFromBitmap(raw, { width: pixels, height: pixels }).toPNG();
      image.addRepresentation({ scaleFactor, width: pixels, height: pixels, buffer: png });
    }
    return image;
  };
  if (process.platform !== 'darwin') {
    return { idle: build((bitmap) => bitmap), live: build(withLiveDot) };
  }
  // The menu bar tints a template image to fit; the live icon keeps its colours and dot.
  const idle = build(asTemplate);
  idle.setTemplateImage(true);
  return { idle, live: build(withLiveDot) };
}
