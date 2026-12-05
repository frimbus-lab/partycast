// Going to a setting on the User Settings page: once its section shows, the control is
// scrolled into view, focused and marked for a moment (a static outline when motion is
// reduced, styles/settings.css). A setting this state does not show, or that cannot be
// changed now, sends focus to the setting that brings it, with one line saying so
// (catalog.ts). A setting still loading, such as a device list, is waited for.

import { useEffect, useState } from 'react';

import { type PlainKey, type SettingEntry, type SettingId, settingEntry } from './catalog';

/** How long a found setting stays marked. */
export const FOUND_MARK_MS = 2000;

/** The attribute that marks a found setting. */
export const FOUND_ATTRIBUTE = 'data-setting-found';

const ENABLED_CONTROL =
  'input:not([disabled]), select:not([disabled]), textarea:not([disabled]), button:not([disabled])';

export function settingElement(root: ParentNode, id: SettingId): HTMLElement | null {
  return root.querySelector<HTMLElement>(`[data-setting="${id}"]`);
}

/**
 * The control to focus for a setting's element: the element if it takes focus, else its
 * chosen option, else its first enabled control; none when every control is disabled.
 */
export function controlOf(element: HTMLElement): HTMLElement | undefined {
  if (element.matches(ENABLED_CONTROL) || element.hasAttribute('tabindex')) {
    return element;
  }
  return (
    element.querySelector<HTMLElement>('input:checked:not([disabled])') ??
    element.querySelector<HTMLElement>(ENABLED_CONTROL) ??
    undefined
  );
}

/** Where going to a setting lands: what to mark and focus, and the line to say. */
export interface Landing {
  readonly mark?: HTMLElement;
  readonly focus?: HTMLElement | null;
  readonly note?: PlainKey;
}

/**
 * Where going to `entry` lands on the page as it is now, or `undefined` to wait for it.
 * `fallback` is focused for a hidden setting that no other setting brings.
 */
export function landing(root: ParentNode, entry: SettingEntry, fallback: HTMLElement | null) {
  const element = settingElement(root, entry.id);
  const control = element ? controlOf(element) : undefined;
  if (element && control) {
    return { mark: element, focus: control } satisfies Landing;
  }
  if (!entry.hidden) {
    return undefined;
  }
  const { reveal, note } = entry.hidden;
  const revealer = reveal ? settingElement(root, reveal) : null;
  const revealControl = revealer ? controlOf(revealer) : undefined;
  return revealer && revealControl
    ? ({ mark: revealer, focus: revealControl, note } satisfies Landing)
    : ({ focus: fallback, note } satisfies Landing);
}

/** Focuses and marks where a landing says; returns what takes the mark off again. */
function land({ mark, focus }: Landing): () => void {
  mark?.scrollIntoView?.({ block: 'center' });
  focus?.focus();
  if (!mark) {
    return () => undefined;
  }
  mark.setAttribute(FOUND_ATTRIBUTE, '');
  const timer = setTimeout(() => mark.removeAttribute(FOUND_ATTRIBUTE), FOUND_MARK_MS);
  return () => {
    clearTimeout(timer);
    mark.removeAttribute(FOUND_ATTRIBUTE);
  };
}

/** Where the page is: its panel, and the section's tab to fall back to. */
export interface PageParts {
  panel(): HTMLElement | null;
  tab(): HTMLElement | null;
}

/**
 * Goes to each requested setting once its section has rendered, waiting for it while it
 * loads; returns the line to show about it, if any.
 */
export function useGoToSetting(request: { readonly id: SettingId } | undefined, page: PageParts) {
  const [note, setNote] = useState<PlainKey>();
  // biome-ignore lint/correctness/useExhaustiveDependencies: once per request.
  useEffect(() => {
    setNote(undefined);
    const panel = page.panel();
    if (!request || !panel) {
      return;
    }
    const entry = settingEntry(request.id);
    let unmark: () => void = () => undefined;
    const tryLanding = () => {
      const found = landing(panel, entry, page.tab());
      if (found) {
        setNote(found.note);
        unmark = land(found);
      }
      return found !== undefined;
    };
    const observer = new MutationObserver(() => tryLanding() && observer.disconnect());
    if (!tryLanding()) {
      observer.observe(panel, { childList: true, subtree: true, attributeFilter: ['disabled'] });
    }
    return () => {
      observer.disconnect();
      unmark();
    };
  }, [request]);
  return note;
}
