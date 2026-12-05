// Focus handed back to a control when a menu or dialog closes, as against focus a person
// moves there. A tooltip shows for the second only: one shown for focus handed back
// would take the next Escape, which the person meant for the dialog the control is in
// (issue #70), and says nothing a screen reader does not already read for the control.

let returning = false;

/** Focuses `element`, if given, as focus handed back. */
export function returnFocus(element: HTMLElement | null | undefined): void {
  returning = true;
  try {
    element?.focus();
  } finally {
    returning = false;
  }
}

/** Whether the focus moving now is focus handed back, read while its events run. */
export function isReturningFocus(): boolean {
  return returning;
}
