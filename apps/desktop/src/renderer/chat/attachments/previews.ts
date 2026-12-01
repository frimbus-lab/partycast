// Image previews of attachments (ADR 0025), fetched from the server with the session, as
// pictures are: the server's own origin, which the network allowlist already permits,
// and `blob:` URLs, which the Content Security Policy already allows. A preview is shown
// only after the client read the image's header itself and found it small enough to
// decode (`image-header.ts`); the bytes are then shown as the type the header names.
// The most recently shown previews are kept.

import { Listeners } from '../../app/listeners';
import type { RestResult } from '../../connection/rest';
import type { ObjectUrls } from '../../profile/pictures';
import type { ServerConnections } from '../../store/server-connections';
import { headerOf, isPreviewable, MAX_PREVIEW_BYTES } from './image-header';

/** Previews kept at once; the least recently shown goes first. */
export const MAX_PREVIEWS = 48;
/** A preview that has not arrived by then is given up, and shown as a file. */
export const PREVIEW_TIMEOUT_MS = 60_000;

export type Preview =
  | { readonly state: 'loading' | 'failed' }
  | { readonly state: 'ready'; readonly url: string };

const LOADING: Preview = { state: 'loading' };

export class PreviewCache {
  /** In the order last shown, oldest first. */
  private readonly entries = new Map<string, Preview>();
  private readonly listeners = new Listeners();

  constructor(
    private readonly connections: Pick<ServerConnections, 'get'>,
    private readonly urls: ObjectUrls,
  ) {}

  readonly subscribe = this.listeners.add;

  get(origin: string, id: number): Preview {
    return this.entries.get(key(origin, id)) ?? LOADING;
  }

  /** Starts loading the preview once; shows it again if it is loaded. */
  load(origin: string, id: number): void {
    const name = key(origin, id);
    const entry = this.entries.get(name);
    if (entry) {
      this.entries.delete(name);
      this.entries.set(name, entry);
      return;
    }
    const connection = this.connections.get(origin);
    if (!connection) {
      return;
    }
    this.entries.set(name, LOADING);
    void connection.rest
      .getBlob(`/attachments/${id}`, MAX_PREVIEW_BYTES, PREVIEW_TIMEOUT_MS)
      .catch((): RestResult<Blob> => ({ ok: false, reason: 'unreachable' }))
      .then((result) => this.checked(result))
      .then((preview) => this.settle(name, preview));
  }

  /** The image as a URL, if its own header says it is small enough to decode. */
  private async checked(result: RestResult<Blob>): Promise<Preview> {
    if (!result.ok) {
      return { state: 'failed' };
    }
    const header = await headerOf(result.value).catch(() => undefined);
    if (!header || !isPreviewable(header, result.value.size)) {
      return { state: 'failed' };
    }
    const url = this.urls.create(new Blob([result.value], { type: header.type }));
    return { state: 'ready', url };
  }

  private settle(name: string, preview: Preview): void {
    if (!this.entries.has(name)) {
      if (preview.state === 'ready') {
        this.urls.revoke(preview.url);
      }
      return;
    }
    this.entries.set(name, preview);
    this.evict();
    this.listeners.emit();
  }

  private evict(): void {
    for (const [name, entry] of this.entries) {
      if (this.entries.size <= MAX_PREVIEWS) {
        return;
      }
      if (entry.state === 'ready') {
        this.urls.revoke(entry.url);
      }
      this.entries.delete(name);
    }
  }
}

const key = (origin: string, id: number) => `${origin} ${id}`;
