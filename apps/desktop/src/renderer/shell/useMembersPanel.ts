// The member list of the server shown: where it shows (members-panel.ts), and showing or
// hiding it from the channel header's button or the shortcut. Hiding it in a wide window
// is remembered for that server on this device; opening it in a narrow one, over the
// conversation, lasts until Escape, a press outside it, its close button, the toggle, a
// wider window or another server. Focus moves into it when it opens there, and back to
// the toggle when it closes.

import {
  createContext,
  type RefObject,
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';

import { MAX_PROFILE_SERVERS } from '../../shared/settings';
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
  /** The header's toggle, where focus returns when the list closes over the chat. */
  readonly toggleRef: RefObject<HTMLButtonElement | null>;
  /** The list, outside which a press closes it over the chat. */
  readonly listRef: RefObject<HTMLElement | null>;
  toggle(): void;
  close(): void;
}

export function useMembersPanel(origin: string): MembersPanel {
  const hidden = useHidden(origin);
  const narrow = useNarrow();
  const [overlay, setOverlay] = useState(false);
  if (overlay && !narrow) {
    // Widening the window puts the list back in its column; opened over the chat no more.
    setOverlay(false);
  }
  const toggleRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLElement>(null);
  const close = () => {
    setOverlay(false);
    toggleRef.current?.focus();
  };
  const toggle = () => {
    if (!narrow) {
      hidden.flip();
    } else if (overlay) {
      close();
    } else {
      setOverlay(true);
    }
  };
  useLatest(membersShortcut.add, toggle);
  const panel = {
    view: membersView({ hidden: hidden.value, narrow, overlay }),
    toggleRef,
    listRef,
  };
  useDismiss({ ...panel, close, toggle });
  return { ...panel, toggle, close };
}

/** Whether the list is hidden on `origin`, and hiding or showing it there, remembered. */
function useHidden(origin: string) {
  const { settings } = useServices();
  const value = useSettings(settings).layout.membersHidden.includes(origin);
  const flip = () => {
    settings
      .changeFrom(({ layout }) => {
        // Past the limit, the oldest servers' choices are forgotten.
        const membersHidden = toggledHidden(layout.membersHidden, origin);
        return { layout: { ...layout, membersHidden: membersHidden.slice(-MAX_PROFILE_SERVERS) } };
      })
      .catch((error: unknown) => console.error('Could not remember the member list', error));
  };
  return { value, flip };
}

/** Subscribes `listener`'s latest version to `subscribe`, once. */
function useLatest(subscribe: (listener: () => void) => () => void, listener: () => void) {
  const latest = useRef(listener);
  latest.current = listener;
  useEffect(() => subscribe(() => latest.current()), [subscribe]);
}

/**
 * While the list shows over the chat: Escape closes it first, before the chat below
 * hears it, and so does a press outside it, other than on the toggle, which toggles.
 */
function useDismiss(panel: MembersPanel) {
  const latest = useRef(panel.close);
  latest.current = panel.close;
  const open = panel.view === 'overlay';
  const { listRef, toggleRef } = panel;
  useEffect(() => {
    if (!open) {
      return;
    }
    const keyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) {
        event.preventDefault();
        event.stopPropagation();
        latest.current();
      }
    };
    const press = ({ target }: MouseEvent) => {
      const inside = [listRef.current, toggleRef.current].some(
        (node) => target instanceof Node && node?.contains(target),
      );
      if (!inside) {
        latest.current();
      }
    };
    document.addEventListener('keydown', keyDown, true);
    document.addEventListener('mousedown', press);
    return () => {
      document.removeEventListener('keydown', keyDown, true);
      document.removeEventListener('mousedown', press);
    };
  }, [open, listRef, toggleRef]);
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
