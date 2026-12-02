// The files being attached on one server, by channel (ADR 0025). Like drafts, they live
// in the renderer's memory for the session and are never written to disk; a `File` from
// the picker or a drop is read from where it already is. Each upload starts once the
// connection can take it, a few at a time, and one that cannot reach the server waits
// and starts again when the connection is back. Removing a file cancels its upload and
// deletes what the server stored. The services hold one registry; it keeps the uploads
// of each connection.

import type { Attachment } from '@partycast/protocol';

import { sanitizeFileName } from '../../../shared/file-name';
import { Listeners } from '../../app/listeners';
import type { ObjectUrls } from '../../profile/pictures';
import type { ServerConnection } from '../../store/server-connection';
import { isAttachment } from '../api';
import { headerOf, isPreviewable } from './image-header';
import { fileProblem, takesFiles } from './limits';
import { changed, problemOf, type Upload } from './upload-state';

/** Uploads running at once on one server. */
export const PARALLEL_UPLOADS = 3;

const NONE: readonly Upload[] = [];

interface Entry {
  readonly channelId: number;
  readonly file: Blob;
  controller?: AbortController;
}

export class UploadRegistry {
  private readonly servers = new WeakMap<ServerConnection, ChannelUploads>();

  constructor(private readonly urls: ObjectUrls) {}

  for(connection: ServerConnection): ChannelUploads {
    let uploads = this.servers.get(connection);
    if (!uploads) {
      uploads = new ChannelUploads(connection, this.urls);
      this.servers.set(connection, uploads);
    }
    return uploads;
  }
}

export class ChannelUploads {
  private readonly lists = new Map<number, readonly Upload[]>();
  private readonly entries = new Map<string, Entry>();
  private readonly listeners = new Listeners();
  private counter = 0;
  private open = false;

  constructor(
    private readonly connection: ServerConnection,
    private readonly urls: ObjectUrls,
  ) {
    connection.subscribe(() => this.connectionChanged());
  }

  readonly subscribe = this.listeners.add;

  get(channelId: number): readonly Upload[] {
    return this.lists.get(channelId) ?? NONE;
  }

  /** Attaches `files`; those over a limit stay in the list with their problem. */
  add(channelId: number, files: readonly File[]): void {
    const limits = this.connection.getState().server.attachments;
    const room = (limits?.maxFilesPerMessage ?? 0) - this.get(channelId).length;
    const added = files.map((file, index): Upload => {
      this.counter += 1;
      const localId = `upload-${this.counter}`;
      this.entries.set(localId, { channelId, file });
      const over = takesFiles(limits) && index >= room;
      const problem = over ? 'tooMany' : fileProblem(file.size, limits);
      const name = sanitizeFileName(file.name);
      const base = { localId, name, size: file.size, sent: 0 };
      return problem ? { ...base, state: 'failed', problem } : { ...base, state: 'waiting' };
    });
    this.set(channelId, [...this.get(channelId), ...added]);
    for (const upload of added) {
      void this.preview(channelId, upload);
    }
    this.pump();
  }

  /** Removes a file: cancels its upload, and deletes what the server stored. */
  remove(channelId: number, localId: string): void {
    const upload = this.get(channelId).find((item) => item.localId === localId);
    this.entries.get(localId)?.controller?.abort();
    this.entries.delete(localId);
    if (!upload) {
      return;
    }
    this.release(upload);
    if (upload.attachment) {
      this.forget(upload.attachment.id);
    }
    this.set(
      channelId,
      this.get(channelId).filter((item) => item.localId !== localId),
    );
    this.pump();
  }

  retry(channelId: number, localId: string): void {
    this.set(
      channelId,
      changed(this.get(channelId), localId, ({ problem: _, ...rest }) => ({
        ...rest,
        state: 'waiting',
        sent: 0,
      })),
    );
    this.pump();
  }

  /** The uploaded files, which leave the composer with the message that takes them. */
  take(channelId: number): Attachment[] {
    const uploads = this.get(channelId);
    for (const upload of uploads) {
      this.entries.delete(upload.localId);
      this.release(upload);
    }
    this.set(channelId, NONE);
    return uploads.flatMap((upload) => (upload.attachment ? [upload.attachment] : []));
  }

  /** Puts files a refused message took back in the composer, unless others came since. */
  restore(channelId: number, attachments: readonly Attachment[]): void {
    if (attachments.length === 0 || this.get(channelId).length > 0) {
      return;
    }
    const restored = attachments.map((attachment): Upload => {
      this.counter += 1;
      const { name, size } = attachment;
      const base = { localId: `upload-${this.counter}`, name: sanitizeFileName(name), size };
      return { ...base, state: 'done', sent: size, attachment };
    });
    this.set(channelId, restored);
  }

  private set(channelId: number, uploads: readonly Upload[]): void {
    if (uploads.length === 0) {
      this.lists.delete(channelId);
    } else {
      this.lists.set(channelId, uploads);
    }
    this.listeners.emit();
  }

  private change(channelId: number, localId: string, update: (upload: Upload) => Upload): void {
    if (this.entries.has(localId)) {
      this.set(channelId, changed(this.get(channelId), localId, update));
    }
  }

  /** Starts waiting uploads, oldest first, while the connection can take them. */
  private pump(): void {
    if (!this.connection.canSend()) {
      return;
    }
    let running = [...this.lists.values()].flat().filter((u) => u.state === 'uploading').length;
    for (const [channelId, uploads] of this.lists) {
      for (const upload of uploads) {
        if (upload.state === 'waiting' && running < PARALLEL_UPLOADS) {
          running += 1;
          this.start(channelId, upload);
        }
      }
    }
  }

  private start(channelId: number, upload: Upload): void {
    const entry = this.entries.get(upload.localId);
    if (!entry) {
      return;
    }
    const controller = new AbortController();
    entry.controller = controller;
    const { localId } = upload;
    this.change(channelId, localId, (item) => ({ ...item, state: 'uploading', sent: 0 }));
    const path = `/channels/${channelId}/attachments?name=${encodeURIComponent(upload.name)}`;
    const onProgress = (sent: number) =>
      this.change(channelId, localId, (item) => ({ ...item, sent: Math.min(sent, item.size) }));
    void this.connection.rest
      .sendFile<unknown>(path, entry.file, { onProgress, signal: controller.signal })
      .catch(() => ({ ok: false, reason: 'unreachable' }) as const)
      .then((result) => {
        if (controller.signal.aborted) {
          return;
        }
        this.change(channelId, localId, (item) =>
          result.ok && isAttachment(result.value)
            ? { ...item, state: 'done', sent: item.size, attachment: result.value }
            : { ...item, state: 'failed', problem: result.ok ? 'other' : problemOf(result) },
        );
        this.pump();
      });
  }

  /** A thumbnail for an image the client checked itself; never for anything else. */
  private async preview(channelId: number, upload: Upload): Promise<void> {
    const entry = this.entries.get(upload.localId);
    if (!entry || upload.state === 'failed') {
      return;
    }
    const header = await headerOf(entry.file).catch(() => undefined);
    if (!isPreviewable(header, entry.file.size) || !this.entries.has(upload.localId)) {
      return;
    }
    const preview = this.urls.create(entry.file);
    this.change(channelId, upload.localId, (item) => ({ ...item, preview }));
  }

  private release(upload: Upload): void {
    if (upload.preview) {
      this.urls.revoke(upload.preview);
    }
  }

  /** Deletes a removed file the server already stored; it would expire anyway. */
  private forget(id: number): void {
    this.connection.rest.request('DELETE', `/attachments/${id}`).catch((error: unknown) => {
      console.warn('Could not remove an uploaded file', error);
    });
  }

  /** When the connection is back, files that could not reach the server go again. */
  private connectionChanged(): void {
    const open = this.connection.canSend();
    if (open && !this.open) {
      for (const [channelId, uploads] of this.lists) {
        for (const upload of uploads) {
          if (upload.state === 'failed' && upload.problem === 'network') {
            this.retry(channelId, upload.localId);
          }
        }
      }
      this.pump();
    }
    this.open = open;
  }
}
