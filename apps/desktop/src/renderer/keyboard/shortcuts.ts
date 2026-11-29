// The app-wide keyboard shortcuts, from the key event alone. Pure, so the mapping is
// tested without a window. "Mod" is Cmd on macOS and Ctrl elsewhere. Letters, the slash
// and the comma are also found by their place (`code`), so the shortcuts work on
// keyboards whose layout has no Latin letters.

export type Shortcut =
  | 'switcher'
  | 'sheet'
  | 'settings'
  | 'members'
  | 'nextUnread'
  | 'previousUnread';

export interface KeyPress {
  readonly key: string;
  /** The physical key, e.g. `KeyK`, whatever the layout types. */
  readonly code: string;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly altKey: boolean;
  readonly shiftKey: boolean;
}

/** Where focus is: a text field uses Alt+Shift and the arrows to select text. */
export interface KeyTarget {
  readonly inTextField?: boolean;
}

/** The shortcut `event` presses, if any. */
export function shortcutOf(
  event: KeyPress,
  mac: boolean,
  target: KeyTarget = {},
): Shortcut | undefined {
  const mod = mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
  const k = event.key.toLowerCase() === 'k' || event.code === 'KeyK';
  if (mod && !event.altKey && !event.shiftKey && k) {
    return 'switcher';
  }
  const u = event.key.toLowerCase() === 'u' || event.code === 'KeyU';
  if (mod && !event.altKey && !event.shiftKey && u) {
    return 'members';
  }
  const comma = event.key === ',' || event.code === 'Comma';
  if (mod && !event.altKey && !event.shiftKey && comma) {
    return 'settings';
  }
  const slash = event.key === '/' || event.key === '?' || event.code === 'Slash';
  if (mod && !event.altKey && slash) {
    return 'sheet';
  }
  const plainAlt =
    event.altKey && event.shiftKey && !event.ctrlKey && !event.metaKey && !target.inTextField;
  if (plainAlt && event.key === 'ArrowDown') {
    return 'nextUnread';
  }
  if (plainAlt && event.key === 'ArrowUp') {
    return 'previousUnread';
  }
  return undefined;
}

/** Whether the app runs on macOS, for the modifier key. */
export function isMac(platform: string): boolean {
  return /mac/i.test(platform);
}

/** What a message does on its own keys, when it has focus. */
export type MessageKey = 'edit' | 'reply' | 'delete' | 'react';

export function messageKeyOf(event: KeyPress): MessageKey | undefined {
  if (event.ctrlKey || event.metaKey || event.altKey) {
    return undefined;
  }
  const letter = (name: string) =>
    !event.shiftKey &&
    (event.key.toLowerCase() === name || event.code === `Key${name.toUpperCase()}`);
  if (letter('e')) {
    return 'edit';
  }
  if (letter('r')) {
    return 'reply';
  }
  if (event.key === 'Delete' || event.key === 'Backspace') {
    return 'delete';
  }
  return event.key === '+' ? 'react' : undefined;
}
