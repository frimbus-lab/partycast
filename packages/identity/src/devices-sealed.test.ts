// identity-devices-v1.json, part 2: pairing, sibling messages and the recovery snapshot,
// reproduced byte for byte with the fixed ephemeral keys the file states.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { aeadSeal } from './aead';
import { boxPublicKey } from './box-key';
import { deriveSiblingBoxKey, deriveSiblingSigningSeed } from './device';
import { deriveKeyPair, sealWithEphemeral } from './hpke';
import {
  deriveRecoveryBoxKey,
  formatPairingLink,
  formatShortCode,
  GuestPairing,
  HostPairing,
  MAX_PAIRING_PLAINTEXT,
  openSiblingMessage,
  openSnapshot,
  PairingError,
  pairingSlot,
  parsePairingInvite,
  parsePairingSlot,
  recoveryPublicKeys,
  SiblingError,
  snapshotPlaintext,
} from './index';
import { siblingInfo, signedSiblingJson } from './sibling';
import { snapshotInfo } from './snapshot';
import type { SealedVectors } from './test-support/sealed-vectors';

const path = join(import.meta.dirname, '../../../docs/spec/test-vectors/identity-devices-v1.json');
const v: SealedVectors = JSON.parse(readFileSync(path, 'utf8'));
const hex = (text: string) => new Uint8Array(Buffer.from(text, 'hex'));
const toHex = (bytes: Uint8Array) => Buffer.from(bytes).toString('hex');
const utf8 = (text: string) => new TextEncoder().encode(text);
const b64u = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64url');
const share = (s: SealedVectors['pairing']['host']) => ({
  privateKey: hex(s.privateHex),
  nonce: Buffer.from(s.nonce, 'base64url'),
});

describe('pairing codes', () => {
  const { pairing } = v;

  it('formats the slot, the short code and the app link', () => {
    expect(pairingSlot(hex(pairing.slotBytesHex))).toBe(pairing.slot);
    const invite = { relay: pairing.relay, slot: pairing.slot };
    expect(formatShortCode(invite)).toBe(pairing.shortCode);
    expect(formatPairingLink(invite, pairing.fingerprint)).toBe(pairing.appLink);
  });

  it('decodes and refuses slots', () => {
    for (const { typed, slot } of pairing.slots.decodings) {
      expect(parsePairingSlot(typed), typed).toBe(slot);
    }
    for (const { value, reason } of pairing.slots.invalid) {
      expect(parsePairingSlot(value), reason).toBeUndefined();
    }
  });

  it('parses and refuses invites', () => {
    for (const { value, relay, slot, fingerprint } of pairing.invites.valid) {
      const expected = fingerprint === null ? { relay, slot } : { relay, slot, fingerprint };
      expect(parsePairingInvite(value), value).toEqual(expected);
    }
    for (const { value, reason } of pairing.invites.invalid) {
      expect(parsePairingInvite(value), reason).toBeUndefined();
    }
  });
});

describe('the pairing handshake', () => {
  const { pairing } = v;
  const context = { slot: pairing.slot, relay: pairing.relay };

  it('reproduces the commitment, transcript, comparison code and first messages', () => {
    const guest = new GuestPairing(context, share(pairing.guest));
    expect(guest.reveal).toEqual({ key: pairing.guest.public, nonce: pairing.guest.nonce });
    expect(guest.commitment).toBe(pairing.handshake.commitment);
    const host = new HostPairing(context, share(pairing.host), guest.commitment);
    expect(host.offer).toEqual({ key: pairing.host.public, nonce: pairing.host.nonce });
    const [hostSide, guestSide] = [host.reveal(guest.reveal), guest.accept(host.offer)];
    expect(toHex(hostSide.transcript)).toBe(pairing.handshake.transcriptHex);
    expect(hostSide.comparisonCode).toBe(pairing.handshake.comparisonCode);
    const [h, g] = [hostSide.confirm(), guestSide.confirm()];
    const { guestFirst, hostFirst } = pairing.handshake;
    expect(toHex(g.seal(utf8(guestFirst.plaintext)))).toBe(guestFirst.ciphertextHex);
    expect(h.open(hex(guestFirst.ciphertextHex))).toEqual(utf8(guestFirst.plaintext));
    expect(toHex(h.seal(utf8(hostFirst.plaintext)))).toBe(hostFirst.ciphertextHex);
    expect(g.open(hex(hostFirst.ciphertextHex))).toEqual(utf8(hostFirst.plaintext));
  });

  it('ends the channel on a plaintext above 192 KiB, even one that decrypts', () => {
    const guest = new GuestPairing(context, share(pairing.guest));
    const host = new HostPairing(context, share(pairing.host), guest.commitment)
      .reveal(guest.reveal)
      .confirm();
    const key = hex(pairing.handshake.guestToHostHex);
    const transcript = hex(pairing.handshake.transcriptHex);
    const nonce = (counter: number) => Uint8Array.of(0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, counter);
    const exact = aeadSeal(key, nonce(0), transcript, new Uint8Array(MAX_PAIRING_PLAINTEXT));
    expect(host.open(exact)).toHaveLength(MAX_PAIRING_PLAINTEXT);
    const over = aeadSeal(key, nonce(1), transcript, new Uint8Array(MAX_PAIRING_PLAINTEXT + 1));
    expect(() => host.open(over)).toThrow(new PairingError('decrypt'));
  });

  it('refuses a low-order key and a mismatched reveal', () => {
    const { zeroKey, mismatchedReveal } = pairing.rejections;
    const guest = new GuestPairing(context, share(pairing.guest));
    const zero = { key: zeroKey.public, nonce: pairing.host.nonce };
    expect(() => guest.accept(zero), zeroKey.reason).toThrow(new PairingError('zeroSharedSecret'));
    const host = new HostPairing(context, share(pairing.host), guest.commitment);
    const reveal = { key: mismatchedReveal.public, nonce: mismatchedReveal.nonce };
    expect(() => host.reveal(reveal), mismatchedReveal.reason).toThrow(
      new PairingError('commitmentMismatch'),
    );
  });
});

describe('sibling messages', () => {
  const { sibling } = v;
  const recipient = {
    boxKey: deriveSiblingBoxKey(hex(sibling.recipientMasterSeedHex)),
    deviceId: sibling.recipientDeviceId,
    server: sibling.fingerprint,
  };
  const directory = (id: string) =>
    id === sibling.senderDeviceId ? sibling.senderSignKey : undefined;

  it('signs and seals the message byte for byte', () => {
    const seed = deriveSiblingSigningSeed(hex(sibling.senderMasterSeedHex));
    const signed = signedSiblingJson(seed, utf8(sibling.payload));
    expect(new TextDecoder().decode(signed)).toBe(sibling.signed);
    const ephemeral = deriveKeyPair(hex(sibling.ikmEHex));
    const info = siblingInfo(sibling.fingerprint);
    const sealed = sealWithEphemeral(
      ephemeral,
      boxPublicKey(recipient.boxKey),
      info,
      new Uint8Array(),
      signed,
    );
    expect(b64u(sealed)).toBe(sibling.wire);
  });

  it('opens it and runs the four checks', () => {
    const payload = openSiblingMessage(recipient, sibling.wire, directory, () => false);
    expect(JSON.stringify(payload)).toBe(sibling.payload);
    expect(() => openSiblingMessage(recipient, sibling.wire, directory, () => true)).toThrow(
      new SiblingError('replayed'),
    );
    for (const { wire, error, reason } of sibling.rejections) {
      expect(() => openSiblingMessage(recipient, wire, directory, () => false), reason).toThrow(
        new SiblingError(error),
      );
    }
  });
});

describe('the recovery snapshot', () => {
  const { snapshot } = v.recovery;
  const entropy = hex(v.recovery.entropyHex);

  it('pads and seals the snapshot byte for byte', () => {
    const content = JSON.parse(snapshot.snapshot);
    const plaintext = snapshotPlaintext(content);
    expect(plaintext).toHaveLength(snapshot.plaintextLength);
    const info = snapshotInfo(v.sibling.fingerprint);
    const sealed = sealWithEphemeral(
      deriveKeyPair(hex(snapshot.ikmEHex)),
      recoveryPublicKeys(entropy).boxKey,
      info,
      new Uint8Array(),
      plaintext,
    );
    expect(b64u(sealed)).toBe(snapshot.wire);
    expect(
      openSnapshot(deriveRecoveryBoxKey(entropy), v.sibling.fingerprint, snapshot.wire),
    ).toEqual(content);
  });
});
