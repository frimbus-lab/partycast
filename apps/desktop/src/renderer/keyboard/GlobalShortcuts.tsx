// Shortcuts that work anywhere in the app (shortcuts.ts): the quick switcher, the
// shortcut sheet, and moving to the next or previous unread channel.

import { useEffect, useState } from 'react';

import { useServices } from '../app/services';
import { nextUnread, type ServerChannels } from '../navigation/unread-channels';
import type { ServerConnections } from '../store/server-connections';
import { isTextChannel, isUnread } from '../store/server-state';
import { QuickSwitcher } from '../switcher/QuickSwitcher';
import { ShortcutSheet } from './ShortcutSheet';
import { isMac, shortcutOf } from './shortcuts';

type Open = 'switcher' | 'sheet' | undefined;

export function GlobalShortcuts({ platform }: { platform: string }) {
  const [open, setOpen] = useState<Open>();
  const mac = isMac(platform);
  useShortcutKeys(mac, setOpen);
  const close = () => setOpen(undefined);
  if (open === 'switcher') {
    return <QuickSwitcher close={close} />;
  }
  return open === 'sheet' ? <ShortcutSheet close={close} mac={mac} /> : null;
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

function useShortcutKeys(mac: boolean, setOpen: (open: Open) => void) {
  const { connections, navigation } = useServices();
  useEffect(() => {
    const keyDown = (event: KeyboardEvent) => {
      const shortcut = shortcutOf(event, mac, { inTextField: isTextField(event.target) });
      if (!shortcut) {
        return;
      }
      event.preventDefault();
      if (shortcut === 'switcher' || shortcut === 'sheet') {
        setOpen(shortcut);
        return;
      }
      const direction = shortcut === 'nextUnread' ? 1 : -1;
      const place = nextUnread(unreadMap(connections), navigation.viewing(), direction);
      if (place) {
        navigation.open(place);
      }
    };
    window.addEventListener('keydown', keyDown);
    return () => window.removeEventListener('keydown', keyDown);
  }, [connections, navigation, mac, setOpen]);
}
