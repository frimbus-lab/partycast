// Shortcuts that work anywhere in the app (shortcuts.ts): the quick switcher, the
// shortcut sheet, the User Settings, the member list, and moving to the next or previous
// unread channel. The switcher and the sheet are shown here; the settings by Root, and
// the member list by the server shown.

import { useEffect, useSyncExternalStore } from 'react';

import type { Overlays } from '../app/overlays';
import { useServices } from '../app/services';
import { nextUnread, type ServerChannels } from '../navigation/unread-channels';
import { membersShortcut } from '../shell/members-panel';
import type { ServerConnections } from '../store/server-connections';
import { isTextChannel, isUnread } from '../store/server-state';
import { QuickSwitcher } from '../switcher/QuickSwitcher';
import { ShortcutSheet } from './ShortcutSheet';
import { isMac, type Shortcut, shortcutOf } from './shortcuts';

export function GlobalShortcuts({ platform }: { platform: string }) {
  const { overlays } = useServices();
  const open = useSyncExternalStore(overlays.subscribe, overlays.get);
  const mac = isMac(platform);
  useShortcutKeys(mac);
  const close = () => overlays.close();
  if (open?.kind === 'switcher') {
    return <QuickSwitcher close={close} />;
  }
  return open?.kind === 'sheet' ? <ShortcutSheet close={close} mac={mac} /> : null;
}

/** Whether `target` takes typed text, where the arrows move and select within it. */
function isTextField(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLTextAreaElement ||
    (target instanceof HTMLInputElement && target.type !== 'checkbox' && target.type !== 'radio') ||
    (target instanceof HTMLElement && target.isContentEditable)
  );
}

/** Every server's text channels, in order, with whether each is unread. */
function unreadMap(connections: ServerConnections): ServerChannels[] {
  return connections.list().map((connection) => {
    const state = connection.getState();
    const channels = state.channels.filter(isTextChannel);
    return {
      origin: connection.server.origin,
      channels: channels.map((channel) => ({ id: channel.id, unread: isUnread(state, channel) })),
    };
  });
}

/** Opens what an overlay shortcut names; true if `shortcut` was one. */
function openOverlay(overlays: Overlays, shortcut: Shortcut): boolean {
  if (shortcut === 'settings') {
    overlays.openSettings();
  } else if (shortcut === 'switcher' || shortcut === 'sheet') {
    overlays.open({ kind: shortcut });
  }
  return shortcut === 'settings' || shortcut === 'switcher' || shortcut === 'sheet';
}

function useShortcutKeys(mac: boolean) {
  const { connections, navigation, overlays } = useServices();
  useEffect(() => {
    const keyDown = (event: KeyboardEvent) => {
      const shortcut = shortcutOf(event, mac, { inTextField: isTextField(event.target) });
      if (!shortcut) {
        return;
      }
      event.preventDefault();
      if (shortcut === 'members') {
        // Not under an overlay, where the list cannot be seen.
        if (!overlays.get()) {
          membersShortcut.emit();
        }
        return;
      }
      if (openOverlay(overlays, shortcut)) {
        return;
      }
      const direction = shortcut === 'nextUnread' ? 1 : -1;
      const place = nextUnread(unreadMap(connections), navigation.viewing(), direction);
      if (place) {
        overlays.close();
        navigation.open(place);
      }
    };
    window.addEventListener('keydown', keyDown);
    return () => window.removeEventListener('keydown', keyDown);
  }, [connections, navigation, overlays, mac]);
}
