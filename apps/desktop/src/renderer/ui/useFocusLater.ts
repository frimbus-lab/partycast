// Moving focus once the next render has committed: after a dialog has closed and handed
// focus back to its opener, which may be about to disappear (a deleted channel's button),
// or is already gone (a control the member's new role hides).

import { useEffect, useState } from 'react';

/** What to focus, found when the render commits; nothing found leaves focus as it is. */
export type FocusTarget = () => HTMLElement | null | undefined;

/** Returns a function that focuses its target after the next commit. */
export function useFocusLater(): (target: FocusTarget) => void {
  const [target, setTarget] = useState<{ readonly find: FocusTarget }>();
  useEffect(() => {
    if (target) {
      target.find()?.focus();
      setTarget(undefined);
    }
  }, [target]);
  return (find) => setTarget({ find });
}
