// The new device's side of linking (identity §15), played by the test process against a
// real relay with @partycast/identity: it joins the slot as guest, runs the handshake,
// sends its description once "its person" confirms, reads the bundle, redeems each
// device invitation with `enroll` (joining §5) and reports each server to the host.

import { randomBytes } from 'node:crypto';

import {
  deriveMemberSeed,
  GuestPairing,
  type PairingChannel,
  type PairingInvite,
  publicKeyString,
  siblingPublicKeys,
  signingKeyFromSeed,
  signMemberAuth,
} from '@partycast/identity';
import type { Device } from '@partycast/protocol';

/** A frame queue over a WebSocket to the relay. */
class RelaySocket {
  private readonly frames: Record<string, string>[] = [];
  private waiting: ((frame: Record<string, string>) => void) | undefined;
  private readonly socket: WebSocket;
  readonly opened: Promise<void>;

  constructor(url: string) {
    this.socket = new WebSocket(url);
    this.opened = new Promise((resolve, reject) => {
      this.socket.addEventListener('open', () => resolve());
      this.socket.addEventListener('error', () => reject(new Error(`Could not open ${url}`)));
    });
    this.socket.addEventListener('message', (event) => {
      const frame = JSON.parse(String(event.data)) as Record<string, string>;
      const waiting = this.waiting;
      this.waiting = undefined;
      waiting ? waiting(frame) : this.frames.push(frame);
    });
  }

  send(frame: unknown): void {
    this.socket.send(JSON.stringify(frame));
  }

  sendData(bytes: Uint8Array): void {
    this.send({ type: 'data', data: Buffer.from(bytes).toString('base64url') });
  }

  /** The next `data` frame's bytes; throws on `end`. */
  async data(): Promise<Uint8Array> {
    for (;;) {
      const frame =
        this.frames.shift() ??
        (await new Promise<Record<string, string>>((r) => (this.waiting = r)));
      if (frame.type === 'data') {
        return new Uint8Array(Buffer.from(frame.data ?? '', 'base64url'));
      }
      if (frame.type === 'end') {
        throw new Error(`The relay ended the pairing: ${frame.reason}`);
      }
    }
  }

  close(): void {
    this.socket.close();
  }
}

const encode = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
const decode = (bytes: Uint8Array) =>
  JSON.parse(new TextDecoder().decode(bytes)) as Record<string, unknown>;

/** A device the test process linked: its seed, and its key id and token on the server. */
export interface LinkedRestDevice {
  readonly seed: Uint8Array;
  readonly origin: string;
  readonly fingerprint: string;
  readonly keyId: number;
  /** The session its enrolling sign-in opened. */
  readonly token: string;
  /** The comparison digits it saw. */
  readonly digits: string;
  /** The bundle's settings, as it received them. */
  readonly settings: unknown;
}

/** Joins the pairing `invite` names as a new device called `label`, and links it. */
export async function linkAsGuest(invite: PairingInvite, label: string): Promise<LinkedRestDevice> {
  const seed = new Uint8Array(randomBytes(32));
  const relay = new RelaySocket(
    `${invite.relay.replace(/^http/, 'ws')}/api/v1/pairing/${invite.slot}`,
  );
  await relay.opened;
  relay.send({ type: 'guest' });
  const secret = { privateKey: randomBytes(32), nonce: randomBytes(32) };
  const guest = new GuestPairing({ slot: invite.slot, relay: invite.relay }, secret);
  relay.sendData(encode({ t: 'commit', commit: guest.commitment }));
  const offer = decode(await relay.data()) as { key: string; nonce: string };
  const handshake = guest.accept(offer);
  relay.sendData(encode({ t: 'reveal', ...guest.reveal }));
  const channel = handshake.confirm();
  const device = { ...siblingPublicKeys(seed), label };
  relay.sendData(channel.seal(encode({ t: 'confirmed', v: 1, device })));
  const bundle = decode(channel.open(await relay.data()));
  const linked = await enrollEach({ relay, channel, seed, label, bundle });
  relay.sendData(channel.seal(encode({ t: 'done', v: 1 })));
  relay.close();
  return { ...linked, seed, digits: handshake.comparisonCode, settings: bundle.settings };
}

interface Server {
  readonly origin: string;
  readonly fingerprint: string;
  readonly invitation?: string;
}

/** Enrolls on the first server of the bundle, the one the test runs, and reports it. */
async function enrollEach(parts: {
  relay: RelaySocket;
  channel: PairingChannel;
  seed: Uint8Array;
  label: string;
  bundle: Record<string, unknown>;
}) {
  const { relay, channel, seed, label, bundle } = parts;
  const [server] = bundle.servers as Server[];
  if (!server?.invitation) {
    throw new Error('The bundle carries no invitation');
  }
  const token = await enroll(server, seed, label);
  const devices = (await (
    await fetch(`${server.origin}/api/v1/me/devices`, {
      headers: { authorization: `Bearer ${token}` },
    })
  ).json()) as Device[];
  const keyId = devices.find((d) => d.current)?.id ?? -1;
  const { fingerprint, origin } = server;
  relay.sendData(channel.seal(encode({ t: 'enrolled', v: 1, fingerprint, keyId })));
  return { origin, fingerprint, keyId, token };
}

/** Signs in with `enroll` and the device invitation; resolves the session token. */
async function enroll(server: Server, seed: Uint8Array, label: string): Promise<string> {
  const key = signingKeyFromSeed(deriveMemberSeed(seed, server.fingerprint));
  const clientNonce = randomBytes(32).toString('base64url');
  const challenge = (await post(`${server.origin}/api/v1/auth/challenge`, { clientNonce })) as {
    serverNonce: string;
    issuedAt: number;
  };
  const context = {
    origin: server.origin,
    server: server.fingerprint,
    serverNonce: challenge.serverNonce,
    clientNonce,
    issuedAt: challenge.issuedAt,
  };
  const session = (await post(`${server.origin}/api/v1/auth/session`, {
    key: publicKeyString(key),
    serverNonce: challenge.serverNonce,
    signature: signMemberAuth(key, context),
    enroll: { code: server.invitation },
    label,
  })) as { token: string };
  return session.token;
}

async function post(url: string, body: unknown): Promise<unknown> {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    throw new Error(`POST ${new URL(url).pathname} answered ${response.status}`);
  }
  return response.json();
}
