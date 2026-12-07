// Error codes of the PartyCast API (docs/spec/joining.md §3), decoded the same way in the
// main process and the renderer: unknown codes read as `internal`.

import type { ErrorCode } from '@partycast/protocol';

/** Every known code; the `Record` stops compiling when the protocol adds or removes one. */
const ERROR_CODES: Readonly<Record<ErrorCode, true>> = {
  bad_request: true,
  authentication_failed: true,
  unauthorized: true,
  not_a_member: true,
  invitation_invalid: true,
  password_incorrect: true,
  invalid_nickname: true,
  forbidden: true,
  invalid_channel_name: true,
  invalid_message: true,
  reaction_limit: true,
  invalid_image: true,
  too_many_uploads: true,
  rate_limited: true,
  feature_disabled: true,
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

/**
 * The `error` code of an error body, with unknown codes read as `internal` (joining spec
 * §3), or `undefined` if `body` is not an error body at all.
 */
export function decodeErrorCode(body: unknown): ErrorCode | undefined {
  const error =
    typeof body === 'object' && body !== null ? (body as { error?: unknown }).error : undefined;
  if (typeof error !== 'string') {
    return undefined;
  }
  return Object.hasOwn(ERROR_CODES, error) ? (error as ErrorCode) : 'internal';
}

/**
 * HTTP statuses a reverse proxy answers with when the server behind it is down or does
 * not answer: 502, 503 and 504, and Cloudflare's 520–527 and 530.
 */
export function isGatewayFailure(status: number): boolean {
  return (status >= 502 && status <= 504) || (status >= 520 && status <= 527) || status === 530;
}
