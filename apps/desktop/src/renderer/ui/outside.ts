// Popups close when the person presses the pointer anywhere outside them.

/** Calls `outside` on each pointer press outside `node`; returns a function that stops. */
export function onPointerOutside(node: Node, outside: () => void): () => void {
  const pointerDown = (event: MouseEvent) => {
    if (event.target instanceof Node && !node.contains(event.target)) {
      outside();
    }
  };
  document.addEventListener('mousedown', pointerDown);
  return () => document.removeEventListener('mousedown', pointerDown);
}
