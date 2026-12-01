// Members' pictures, fetched from their server with the session and kept as object URLs
// (docs/spec/profiles.md §1). A digest always names the same picture, so each is fetched
// once. Only well-formed digests are requested, and only PNG responses of a bounded size,
// within a deadline, become pictures; anything else shows initials. The most recently
// shown pictures are kept, and a server's are dropped when it is left. A picture the
// server does not have is not asked for again; one that failed on the way is retried
// when its server reconnects.

import { isDigest } from '../../shared/profile';
import { Listeners } from '../app/listeners';
import type { RestResult } from '../connection/rest';
import type { ServerConnections } from '../store/server-connections';
import { MAX_PICTURE_DOWNLOAD, PICTURE_TIMEOUT_MS } from './api';

/** Pictures kept at once; the least recently shown goes first. */
export const MAX_PICTURES = 256;

type Entry =
  | { readonly state: 'loading' | 'failed' }
  | { readonly state: 'ready'; readonly url: string };

export interface ObjectUrls {
  create(blob: Blob): string;
  revoke(url: string): void;
}

export const browserUrls: ObjectUrls = {
  create: (blob) => URL.createObjectURL(blob),
  revoke: (url) => URL.revokeObjectURL(url),
};

/** Answers that will not change: the server has no such picture, or sent something else. */
const PERMANENT = new Set(['not_found', 'unexpected']);

interface Wanted {
  readonly origin: string;
  readonly digest: string;
}

export class PictureCache {
  /** In the order last shown, oldest first. */
  private readonly entries = new Map<string, Entry>();
  /** Pictures that failed on the way, by key, to retry on reconnecting. */
  private readonly retries = new Map<string, Wanted>();
  private readonly listeners = new Listeners();

  constructor(
    private readonly connections: Pick<ServerConnections, 'get' | 'list' | 'subscribe'>,
    private readonly urls: ObjectUrls = browserUrls,
  ) {
    connections.subscribe(() => this.connectionsChanged());
  }

  readonly subscribe = this.listeners.add;

  /** The picture's URL once it has loaded. */
  url(origin: string, digest: string): string | undefined {
    const entry = this.entries.get(key(origin, digest));
    return entry?.state === 'ready' ? entry.url : undefined;
  }

  /** Keeps a picture that is shown again longer than the others. */
  touch(origin: string, digest: string): void {
    const id = key(origin, digest);
    const entry = this.entries.get(id);
    if (entry) {
      this.entries.delete(id);
      this.entries.set(id, entry);
    }
  }

  /** Starts loading the picture, once. */
  load(origin: string, digest: string): void {
    const id = key(origin, digest);
    const connection = this.connections.get(origin);
    if (this.entries.has(id)) {
      this.touch(origin, digest);
      return;
    }
    if (!isDigest(digest) || !connection) {
      return;
    }
    this.retries.delete(id);
    this.entries.set(id, { state: 'loading' });
    void connection.rest
      .getBlob(`/avatars/${digest}`, MAX_PICTURE_DOWNLOAD, PICTURE_TIMEOUT_MS)
      .catch((): RestResult<Blob> => ({ ok: false, reason: 'unreachable' }))
      .then((result) => this.settle({ origin, digest }, result));
  }

  private settle(wanted: Wanted, result: RestResult<Blob>): void {
    const id = key(wanted.origin, wanted.digest);
    if (!this.entries.has(id)) {
      return;
    }
    if (result.ok && result.value.type.startsWith('image/png')) {
      const blob = new Blob([result.value], { type: 'image/png' });
      this.entries.set(id, { state: 'ready', url: this.urls.create(blob) });
      this.evict();
    } else if (result.ok || PERMANENT.has(result.reason)) {
      this.entries.set(id, { state: 'failed' });
    } else {
      this.entries.delete(id);
      this.retries.set(id, wanted);
    }
    this.listeners.emit();
  }

  /** Lets go of the least recently shown pictures past the limit. */
  private evict(): void {
    for (const [id, entry] of this.entries) {
      if (this.entries.size <= MAX_PICTURES) {
        return;
      }
      this.drop(id, entry);
    }
  }

  private drop(id: string, entry: Entry): void {
    if (entry.state === 'ready') {
      this.urls.revoke(entry.url);
    }
    this.entries.delete(id);
  }

  /** Drops the pictures of servers that were left; retries the others' on reconnecting. */
  private connectionsChanged(): void {
    const origins = new Set(this.connections.list().map((connection) => connection.server.origin));
    let dropped = false;
    for (const [id, entry] of this.entries) {
      if (!origins.has(originOf(id))) {
        this.drop(id, entry);
        dropped = true;
      }
    }
    for (const [id, wanted] of this.retries) {
      const connection = this.connections.get(wanted.origin);
      if (!connection) {
        this.retries.delete(id);
      } else if (connection.getState().status.state === 'connected') {
        this.load(wanted.origin, wanted.digest);
      }
    }
    if (dropped) {
      this.listeners.emit();
    }
  }
}

const key = (origin: string, digest: string) => `${origin} ${digest}`;
const originOf = (id: string) => id.slice(0, id.indexOf(' '));
