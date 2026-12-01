// Each attempt at a test against a real partycast-server starts on a server nobody has
// used, with invitations of its own, so a retry can tell a flake from a failure: an
// earlier attempt cannot have spent the invitations, taken the nicknames (ADR 0021) or
// banned the keys the retry needs. The scripts that start the server
// (`mise run test:desktop-server`, `mise run test:desktop-voice`) pass what this needs.

import { expect } from '@playwright/test';

import { freshServer, invite, restartable } from './server-process';

/** Invitations for one attempt: an owner's, and a member's for five. */
export interface AttemptInvitations {
  readonly owner: string;
  readonly member: string;
}

/** Starts this attempt on a fresh server, and makes its invitations: `owners` owners. */
export async function freshAttempt(owners = 1): Promise<AttemptInvitations> {
  expect(restartable, 'run the script that starts the server, as the file says').toBe(true);
  await freshServer();
  return { owner: invite('owner', owners), member: invite('member', 5) };
}
