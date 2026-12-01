import type { DesktopApi } from '../shared/api';
import type { TestHooks } from '../shared/test-hooks';

declare global {
  interface Window {
    readonly partycast: DesktopApi;
    /** Hooks for the end-to-end tests, only in a build that is not packaged. */
    partycastTest?: TestHooks;
  }
}
