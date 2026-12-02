/**
 * What the end-to-end tests find at `window.partycastTest`, in a build that is not
 * packaged only (renderer/voice/test-hooks.ts).
 */
export interface TestHooks {
  /**
   * Starts the voice room's connection over, as LiveKit does when it cannot resume: the
   * signal connection drops, and the member joins again in a new session, which others
   * may see take the old one's place without it leaving first.
   */
  fullReconnect(): Promise<void>;
  /**
   * Plays LiveKit's server asking the member to reconnect, as it does when it moves them:
   * the client leaves while its signal connection still works, so others see it leave,
   * then joins again in a new session.
   */
  leaveAndReconnect(): Promise<void>;
}
