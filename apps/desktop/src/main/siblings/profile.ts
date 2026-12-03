// The default profile between siblings (ADR 0032): when the person changes their default
// nickname or picture here, a `profile` goes to every sibling, followed, for a new
// picture, by its bytes in `picturePart`s small enough for one message each. Received,
// both go through the profile's own validation as untrusted input: the nickname rules,
// and a picture kept only as a 512-pixel PNG whose SHA-256 is the digest the parts name.
// What is applied never sends anything back, so devices do not echo each other.

import { createHash } from 'node:crypto';
import { decodeBase64url } from '../linking/relay';
import type { ProfileHandlers } from '../profile/handlers';
import type { SettingsStore } from '../settings/store';
import { MAX_SIBLING_PICTURE, PICTURE_PART, type PicturePart, type PictureRef } from './messages';
import type { SiblingSender } from './sender';

export interface ProfileSyncPorts {
  readonly settings: Pick<SettingsStore, 'get'>;
  readonly profile: Pick<
    ProfileHandlers,
    'setNickname' | 'setPicture' | 'removePicture' | 'picture'
  >;
  readonly sender: Pick<SiblingSender, 'send'>;
}

/** A picture being received: its parts by offset, from messages sent at `sentAt` or later. */
interface Assembly extends PictureRef {
  readonly sentAt: number;
  readonly parts: Map<number, Uint8Array>;
}

type ProfileBody = { readonly nickname: string | null; readonly picture?: PictureRef | null };

export class ProfileSync {
  /** The `sentAt` of the newest profile applied, while the app runs. */
  private appliedAt = 0;
  /** What was last sent, so a change that changed nothing sends nothing. */
  private lastSent: string | undefined;
  private assembly: Assembly | undefined;

  constructor(private readonly ports: ProfileSyncPorts) {}

  /** The person changed the default profile here: tells every sibling. */
  async changed({ picture }: { readonly picture: boolean }): Promise<void> {
    const { nickname, picture: digest } = this.ports.settings.get().profile;
    const bytes = digest === null ? null : await this.ports.profile.picture(digest);
    const fits = bytes && bytes.length > 0 && bytes.length <= MAX_SIBLING_PICTURE;
    const ref = digest !== null && fits ? { digest, size: bytes.length } : undefined;
    const sent = digest === null ? { picture: null } : ref ? { picture: ref } : {};
    const body = { nickname: nickname === '' ? null : nickname, ...sent };
    const text = JSON.stringify(body);
    if (text === this.lastSent && !picture) {
      return;
    }
    this.lastSent = text;
    await this.ports.sender.send({ type: 'profile', body });
    if (picture && ref && bytes) {
      await this.sendParts(ref, bytes);
    }
  }

  private async sendParts(ref: PictureRef, bytes: Uint8Array): Promise<void> {
    for (let offset = 0; offset < bytes.length; offset += PICTURE_PART) {
      const data = Buffer.from(bytes.subarray(offset, offset + PICTURE_PART)).toString('base64url');
      await this.ports.sender.send({ type: 'picturePart', body: { ...ref, offset, data } });
    }
  }

  /** A sibling's `profile`, unless a newer one was applied. */
  async received(body: ProfileBody, sentAt: number): Promise<void> {
    if (sentAt < this.appliedAt) {
      return;
    }
    this.appliedAt = sentAt;
    const current = this.ports.settings.get().profile;
    if ((body.nickname ?? '') !== current.nickname) {
      await this.ports.profile.setNickname(body.nickname ?? '');
    }
    if (body.picture === null && current.picture !== null) {
      await this.ports.profile.removePicture();
    } else if (body.picture && body.picture.digest !== current.picture) {
      this.expect(body.picture, sentAt);
    }
  }

  /** A share of a picture; the picture is applied once every byte arrived. */
  async part(part: PicturePart, sentAt: number): Promise<void> {
    if (sentAt < this.appliedAt) {
      return;
    }
    const assembly = this.expect(part, sentAt);
    const bytes = decodeBase64url(part.data);
    if (assembly && bytes) {
      assembly.parts.set(part.offset, bytes);
      await this.finish(assembly);
    }
  }

  /** The assembly for `ref`, started if it is newer than the one running. */
  private expect(ref: PictureRef, sentAt: number): Assembly | undefined {
    const running = this.assembly;
    if (running?.digest === ref.digest && running.size === ref.size) {
      return running;
    }
    if (running && running.sentAt > sentAt) {
      return undefined;
    }
    this.assembly = { digest: ref.digest, size: ref.size, sentAt, parts: new Map() };
    return this.assembly;
  }

  private async finish(assembly: Assembly): Promise<void> {
    const bytes = contiguous(assembly);
    if (!bytes) {
      return;
    }
    this.assembly = undefined;
    const digest = createHash('sha256').update(bytes).digest('hex');
    if (digest === assembly.digest && this.ports.settings.get().profile.picture !== digest) {
      await this.ports.profile.setPicture(bytes);
    }
  }
}

/** The picture's bytes once its parts cover it exactly, end to end; `undefined` before. */
function contiguous({ size, parts }: Assembly): Uint8Array | undefined {
  const chunks: Uint8Array[] = [];
  let at = 0;
  while (at < size) {
    const chunk = parts.get(at);
    if (!chunk) {
      return undefined;
    }
    chunks.push(chunk);
    at += chunk.length;
  }
  return at === size ? new Uint8Array(Buffer.concat(chunks)) : undefined;
}

/**
 * The profile handlers the renderer calls, telling siblings of each change the person
 * makes here. Linking and sibling messages use the plain handlers, so what they apply is
 * not sent back.
 */
export function sharedProfileHandlers(
  handlers: ProfileHandlers,
  sync: { profileChanged(change: { readonly picture: boolean }): Promise<void> },
): ProfileHandlers {
  const tell =
    (picture: boolean) =>
    <T>(work: Promise<T>): Promise<T> =>
      work.then((value) => {
        sync.profileChanged({ picture }).catch((error: unknown) => {
          console.warn('Could not tell the linked devices of the profile', error);
        });
        return value;
      });
  return {
    ...handlers,
    setNickname: (nickname) => tell(false)(handlers.setNickname(nickname)),
    setPicture: (bytes) => tell(true)(handlers.setPicture(bytes)),
    removePicture: () => tell(false)(handlers.removePicture()),
  };
}
