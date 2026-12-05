// Focusing a control that the next renders will show, such as a channel in the sidebar of
// a server that is only now being shown. It waits for the control to appear, and stops
// waiting once the person presses a key or a pointer, whose focus then wins.

/** Focuses the first element matching `selector` once it is in the document. */
export function focusWhenShown(selector: string): void {
  const find = () => document.querySelector<HTMLElement>(selector);
  const stop = () => {
    observer.disconnect();
    window.removeEventListener('keydown', stop, true);
    window.removeEventListener('pointerdown', stop, true);
  };
  const observer = new MutationObserver(() => {
    const element = find();
    if (element) {
      stop();
      element.focus();
    }
  });
  observer.observe(document.body, { childList: true, subtree: true });
  window.addEventListener('keydown', stop, true);
  window.addEventListener('pointerdown', stop, true);
}
