// Moving focus to rows of the message list, which are found by their `data-key`. Row keys
// are made of letters, digits and dashes, so they need no escaping.

/** The row with `key` in the shown channel, if it is rendered. */
export function rowElement(key: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(`.chat__rows [data-key="${key}"]`);
}

/** Every focusable message row, top to bottom. */
export function articleRows(root: ParentNode = document): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>('.chat__rows [role="article"]')];
}

/** The row key of `element` if it is a message row (an article of the feed). */
export function articleKey(element: HTMLElement): string | undefined {
  return element.getAttribute('role') === 'article' ? element.dataset.key : undefined;
}

/**
 * Focuses the row of message `id`; with `neighbour`, the message row after it, or before
 * it at the end, for when the message is about to disappear.
 */
export function focusMessage(id: number, neighbour = false): void {
  const row = rowElement(`message-${id}`);
  if (!row || !neighbour) {
    row?.focus();
    return;
  }
  const rows = articleRows();
  const index = rows.indexOf(row);
  (rows[index + 1] ?? rows[index - 1])?.focus();
}
