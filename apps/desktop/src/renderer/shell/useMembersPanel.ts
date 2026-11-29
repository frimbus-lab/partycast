// The member list of the server shown: where it shows (members-panel.ts), and showing or
// hiding it from the channel header's button or the shortcut. Hiding it in a wide window
// is remembered for that server on this device; opening it in a narrow one lasts until
// it is closed, the window widens, or another server shows.

import { createContext, useContext, useEffect, useState, useSyncExternalStore } from 'react';

import { useServices } from '../app/services';
import { useSettings } from '../store/hooks';
import {
  isNarrow,
  type MembersView,
  membersShortcut,
  membersView,
  toggledHidden,
} from './members-panel';

export interface MembersPanel {
  readonly view: MembersView;
  toggle(): void;
  close(): void;
}

export function useMembersPanel(origin: string): MembersPanel {
  const { settings } = useServices();
  const hidden = useSettings(settings).layout.membersHidden.includes(origin);
  const narrow = useNarrow();
  const [overlay, setOverlay] = useState(false);
  if (overlay && !narrow) {
    // Widening the window puts the list back in its column; opened over the chat no more.
    setOverlay(false);
  }
  const toggle = () => {
    if (narrow) {
      setOverlay((open) => !open);
      return;
    }
    settings
      .changeFrom(({ layout }) => ({
        layout: { ...layout, membersHidden: toggledHidden(layout.membersHidden, origin) },
      }))
      .catch((error: unknown) => console.error('Could not remember the member list', error));
  };
  useEffect(() => membersShortcut.add(toggle));
  return { view: membersView({ hidden, narrow, overlay }), toggle, close: () => setOverlay(false) };
}

const subscribeToWidth = (changed: () => void) => {
  window.addEventListener('resize', changed);
  return () => window.removeEventListener('resize', changed);
};

/** Whether the window is too narrow for the member column, following its resizes. */
function useNarrow(): boolean {
  return useSyncExternalStore(subscribeToWidth, () => isNarrow(window.innerWidth));
}

/** The member list's panel, for the button in the channel header. */
export const MembersPanelContext = createContext<MembersPanel | null>(null);

export const useMembersPanelContext = () => useContext(MembersPanelContext);
