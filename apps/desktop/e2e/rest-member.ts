// A member that lives only in the test process: it joins a real partycast-server with an
// invitation, signing in with the real identity code (docs/spec/joining.md §2), and calls
// the API to seed data. Its token never leaves this module.

import { randomBytes } from 'node:crypto';
import { publicKeyString, signingKeyFromSeed, signMemberAuth } from '@partycast/identity';
import type { Attachment, Channel, Member, Message, SendMessage } from '@partycast/protocol';

export interface RestMember {
  readonly member: Member;
  send(channelId: number, message: SendMessage): Promise<Message>;
  members(): Promise<Member[]>;
  channels(): Promise<Channel[]>;
  /** The newest page of a channel's messages, oldest first. */
  history(channelId: number): Promise<Message[]>;
  remove(messageId: number): Promise<void>;
  /** Creates a channel, as an admin may. */
  createChannel(name: string, kind: 'text' | 'voice'): Promise<Channel>;
  /** Uploads a file to a channel, declaring `type`, which the server ignores. */
  upload(channelId: number, name: string, bytes: Uint8Array, type: string): Promise<Attachment>;
  /** Fetches an attachment: the status, headers and bytes. */
  download(id: number): Promise<{ status: number; headers: Headers; bytes: Uint8Array }>;
}

async function call<T>(
  url: string,
  init: { method: string; token?: string; body?: unknown },
): Promise<T> {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (init.token) {
    headers.authorization = `Bearer ${init.token}`;
  }
  const body = init.body === undefined ? null : JSON.stringify(init.body);
  const response = await fetch(url, { method: init.method, headers, body });
  if (!response.ok) {
    throw new Error(`${init.method} ${new URL(url).pathname} answered ${response.status}`);
  }
  const text = await response.text();
  return (text === '' ? null : JSON.parse(text)) as T;
}

/**
 * Joins the server of `invitation` (a web invitation link) as a new member, with a new
 * key, or the key of `seed` to come back as the same device.
 */
export async function joinAsMember(
  invitation: string,
  nickname: string,
  seed: Uint8Array = randomBytes(32),
): Promise<RestMember> {
  const link = new URL(invitation);
  const { origin } = link;
  const { token, member } = await signIn(link, nickname, seed);
  return {
    member,
    send: (channelId, message) =>
      call<Message>(`${origin}/api/v1/channels/${channelId}/messages`, {
        method: 'POST',
        token,
        body: message,
      }),
    members: () => call<Member[]>(`${origin}/api/v1/members`, { method: 'GET', token }),
    channels: () => call<Channel[]>(`${origin}/api/v1/channels`, { method: 'GET', token }),
    history: (channelId) =>
      call<Message[]>(`${origin}/api/v1/channels/${channelId}/messages`, { method: 'GET', token }),
    createChannel: (name, kind) =>
      call<Channel>(`${origin}/api/v1/channels`, { method: 'POST', token, body: { name, kind } }),
    upload: async (channelId, name, bytes, type) => {
      const url = `${origin}/api/v1/channels/${channelId}/attachments?name=${encodeURIComponent(name)}`;
      const headers = { authorization: `Bearer ${token}`, 'content-type': type };
      const response = await fetch(url, {
        method: 'POST',
        headers,
        body: new Blob([bytes as Uint8Array<ArrayBuffer>]),
      });
      if (response.status !== 201) {
        throw new Error(`uploading ${name} answered ${response.status}`);
      }
      return (await response.json()) as Attachment;
    },
    download: async (id) => {
      const response = await fetch(`${origin}/api/v1/attachments/${id}`, {
        headers: { authorization: `Bearer ${token}` },
      });
      const bytes = new Uint8Array(await response.arrayBuffer());
      return { status: response.status, headers: response.headers, bytes };
    },
    remove: (messageId) =>
      call<null>(`${origin}/api/v1/messages/${messageId}`, { method: 'DELETE', token }).then(
        () => undefined,
      ),
  };
}

/** The challenge and session exchange of joining §2, joining with the link's invitation. */
async function signIn(link: URL, nickname: string, seed: Uint8Array) {
  const { origin } = link;
  const key = signingKeyFromSeed(seed);
  const clientNonce = randomBytes(32).toString('base64url');
  const { serverNonce, issuedAt } = await call<{ serverNonce: string; issuedAt: number }>(
    `${origin}/api/v1/auth/challenge`,
    { method: 'POST', body: { clientNonce } },
  );
  const context = { origin, server: link.hash.slice(1), clientNonce, serverNonce, issuedAt };
  return call<{ token: string; member: Member }>(`${origin}/api/v1/auth/session`, {
    method: 'POST',
    body: {
      key: publicKeyString(key),
      serverNonce,
      signature: signMemberAuth(key, context),
      join: { invitation: link.pathname.replace('/i/', ''), nickname },
    },
  });
}
