import type { ErrorCode } from '@partycast/protocol';
import { describe, expect, it } from 'vitest';

import type { ConnectionFailure, RequestFailure } from '../../shared/servers';
import { type Failure, failureMessage, type RealtimeFailure } from './failures';
import { createTranslator, LOCALES } from './translate';

/** Every reason, as a value; the `Record` types stop compiling when one is added. */
const connection: Record<ConnectionFailure, true> = {
  unreachable: true,
  server_down: true,
  not_partycast: true,
  fingerprint_mismatch: true,
  proof_invalid: true,
  unexpected: true,
};
const request: Record<RequestFailure, true> = {
  invalid_link: true,
  not_joined: true,
  invalid_request: true,
  pin_conflict: true,
  cancelled: true,
  invalid_address: true,
  invalid_fingerprint: true,
};
const codes: Record<ErrorCode, true> = {
  bad_request: true,
  authentication_failed: true,
  unauthorized: true,
  not_a_member: true,
  invitation_invalid: true,
  password_incorrect: true,
  invalid_nickname: true,
  forbidden: true,
  feature_disabled: true,
  invalid_channel_name: true,
  invalid_message: true,
  reaction_limit: true,
  invalid_image: true,
  too_many_uploads: true,
  rate_limited: true,
  busy: true,
  nickname_taken: true,
  banned: true,
  last_owner: true,
  device_revoked: true,
  last_device: true,
  key_in_use: true,
  inbox_full: true,
  approval_not_allowed: true,
  file_too_large: true,
  storage_full: true,
  invalid_attachment: true,
  watch_full: true,
  not_sharing: true,
  not_found: true,
  internal: true,
};
const realtime: Record<RealtimeFailure, true> = {
  too_many_connections: true,
  protocol: true,
  kicked: true,
  left: true,
};

const failures: Failure[] = [
  ...[connection, request, codes, realtime].flatMap((reasons) =>
    Object.keys(reasons).map((reason) => ({ reason }) as Failure),
  ),
  { reason: 'incompatible', update: 'app' },
  { reason: 'incompatible', update: 'server' },
];

describe('failureMessage', () => {
  it.each(LOCALES)('gives every failure its own message in %s', (locale) => {
    const { t } = createTranslator(locale);
    const texts = failures.map((failure) => failureMessage(t, failure));
    expect(new Set(texts).size).toBe(failures.length);
    for (const text of texts) {
      expect(text).not.toMatch(/\{|failure\./);
    }
  });

  it('says which side needs an update when versions do not overlap', () => {
    const { t } = createTranslator('en');
    expect(failureMessage(t, { reason: 'incompatible', update: 'app' })).toMatch(/Update the app/);
    expect(failureMessage(t, { reason: 'incompatible', update: 'server' })).toMatch(
      /ask the host to update the server/i,
    );
  });

  it('reads a reason from a newer main process as internal', () => {
    const { t } = createTranslator('pt-BR');
    const unknown = { reason: 'quota_exceeded' } as unknown as Failure;
    expect(failureMessage(t, unknown)).toBe(failureMessage(t, { reason: 'internal' }));
  });
});
