// Saving a file sent with a message (ADR 0025), as the renderer asks the main process
// over the bridge. The renderer is untrusted, so the main process checks every field.

import { MAX_NAME } from './file-name';

export interface SaveAttachment {
  /** The joined server the file is on. */
  readonly origin: string;
  /** The attachment's id on that server. */
  readonly id: number;
  /** The name to suggest; sanitized again before the dialog. */
  readonly name: string;
  /** The renderer's session token for that server, sent only to it. */
  readonly token: string;
}

/** Longest token accepted; PartyCast's are far shorter. */
const MAX_TOKEN = 1024;
/** Names this long or longer are refused unread. */
const MAX_NAME_INPUT = MAX_NAME * 8;

export function isSaveAttachment(value: unknown): value is SaveAttachment {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const { origin, id, name, token } = value as Record<string, unknown>;
  return (
    typeof origin === 'string' &&
    origin.length <= 2048 &&
    Number.isSafeInteger(id) &&
    (id as number) > 0 &&
    typeof name === 'string' &&
    name.length < MAX_NAME_INPUT &&
    typeof token === 'string' &&
    token.length > 0 &&
    token.length <= MAX_TOKEN &&
    /^[\x21-\x7e]+$/.test(token)
  );
}
