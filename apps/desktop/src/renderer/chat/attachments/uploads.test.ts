import type { Attachment, AttachmentLimits } from '@partycast/protocol';
import { build } from '@partycast/testing';
import { describe, expect, it, vi } from 'vitest';

import type { FileUpload, RestResult } from '../../connection/rest';
import type { ServerConnection } from '../../store/server-connection';
import { formatSize } from './limits';
import { isRetriable, problemOf, readiness, type Upload } from './upload-state';
import { ChannelUploads, PARALLEL_UPLOADS, UploadRegistry } from './uploads';

type Answer = (path: string, file: Blob, upload: FileUpload) => Promise<RestResult<unknown>>;

/** A connection double: its limits, whether it can send, and how uploads are answered. */
function connection(limits: AttachmentLimits | undefined, answer: Answer) {
  const listeners = new Set<() => void>();
  let open = true;
  const fake = {
    getState: () => ({ server: limits ? { attachments: limits } : {} }),
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    canSend: () => open,
    rest: {
      sendFile: vi.fn(answer),
      request: vi.fn(() => Promise.resolve({ ok: true, value: null })),
    },
  };
  const setOpen = (value: boolean) => {
    open = value;
    for (const listener of listeners) {
      listener();
    }
  };
  return { fake, setOpen, connection: fake as unknown as ServerConnection };
}

const urls = { create: vi.fn(() => 'blob:x'), revoke: vi.fn() };
const LIMITS = { maxFileSize: 100, maxFilesPerMessage: 3 };
const STORED = build('Attachment', { name: 'a.txt', mediaType: 'text/plain', size: 2 });
const stored = (id: number): Attachment => ({ ...STORED, id });
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const file = (name = 'a.txt', size = 2) => new File(['x'.repeat(size)], name);

describe('the files being attached', () => {
  it('uploads with progress, then hands the files to the message once', async () => {
    const { connection: server } = connection(LIMITS, (_path, _file, upload) => {
      upload.onProgress(1);
      return Promise.resolve({ ok: true, value: stored(9) });
    });
    const uploads = new ChannelUploads(server, urls);
    uploads.add(1, [file()]);
    expect(uploads.get(1)[0]?.state).toBe('uploading');
    await flush();
    expect(uploads.get(1)[0]).toMatchObject({ state: 'done', sent: 2 });
    expect(readiness(uploads.get(1))).toBe('ready');
    expect(uploads.take(1)).toEqual([stored(9)]);
    expect(uploads.get(1)).toEqual([]);
    uploads.restore(1, [stored(9)]);
    expect(uploads.get(1)).toMatchObject([{ state: 'done', attachment: stored(9) }]);
  });

  it('waits for the connection, and goes again after missing the server', async () => {
    let reachable = false;
    const {
      connection: server,
      setOpen,
      fake,
    } = connection(LIMITS, () =>
      Promise.resolve(
        reachable ? { ok: true, value: stored(4) } : { ok: false, reason: 'unreachable' },
      ),
    );
    setOpen(false);
    const uploads = new ChannelUploads(server, urls);
    uploads.add(1, [file()]);
    expect(uploads.get(1)[0]?.state).toBe('waiting');
    setOpen(true);
    await flush();
    expect(uploads.get(1)[0]).toMatchObject({ state: 'failed', problem: 'network' });
    expect(isRetriable(uploads.get(1)[0] as Upload)).toBe(true);
    reachable = true;
    setOpen(false);
    setOpen(true);
    await flush();
    expect(uploads.get(1)[0]?.state).toBe('done');
    expect(fake.rest.sendFile).toHaveBeenCalledTimes(2);
  });

  it('runs a few uploads at once, and cancels one that is removed', async () => {
    const signals: AbortSignal[] = [];
    const { connection: server } = connection(
      { ...LIMITS, maxFilesPerMessage: 10 },
      (_p, _f, u) => {
        signals.push(u.signal);
        return new Promise(() => undefined);
      },
    );
    const uploads = new ChannelUploads(server, urls);
    uploads.add(1, [file('1'), file('2'), file('3'), file('4')]);
    expect(signals).toHaveLength(PARALLEL_UPLOADS);
    const first = uploads.get(1)[0] as Upload;
    uploads.remove(1, first.localId);
    expect(signals[0]?.aborted).toBe(true);
    expect(signals).toHaveLength(PARALLEL_UPLOADS + 1);
  });

  it('keeps files over the limits with their problem, and uploads none of them', () => {
    const { connection: server, fake } = connection(LIMITS, () => new Promise(() => undefined));
    const uploads = new ChannelUploads(server, urls);
    uploads.add(1, [file('big', 101), file('empty', 0), file('ok'), file('ok2'), file('fourth')]);
    expect(uploads.get(1).map((u) => u.problem)).toEqual([
      'tooLarge',
      'empty',
      undefined,
      'tooMany',
      'tooMany',
    ]);
    expect(fake.rest.sendFile).toHaveBeenCalledTimes(1);
    expect(readiness(uploads.get(1))).toBe('blocked');
    const none = new ChannelUploads(connection(undefined, () => Promise.reject()).connection, urls);
    none.add(1, [file()]);
    expect(none.get(1)[0]?.problem).toBe('notAllowed');
  });

  it('deletes a removed file the server already stored', async () => {
    const { connection: server, fake } = connection(LIMITS, () =>
      Promise.resolve({ ok: true, value: stored(12) }),
    );
    const registry = new UploadRegistry(urls);
    const uploads = registry.for(server);
    expect(registry.for(server)).toBe(uploads);
    uploads.add(2, [file()]);
    await flush();
    uploads.remove(2, (uploads.get(2)[0] as Upload).localId);
    expect(fake.rest.request).toHaveBeenCalledWith('DELETE', '/attachments/12');
  });

  it('names each failure as the composer explains it', () => {
    expect(problemOf({ reason: 'file_too_large' })).toBe('tooLarge');
    expect(problemOf({ reason: 'storage_full' })).toBe('storageFull');
    expect(problemOf({ reason: 'busy' })).toBe('network');
    expect(problemOf({ reason: 'forbidden' })).toBe('other');
    expect(readiness([])).toBe('none');
  });

  it('writes sizes in the reader’s units', () => {
    expect(formatSize(512, 'en')).toBe('512 bytes');
    expect(formatSize(1536, 'en')).toBe('1.5 kB');
    expect(formatSize(25 * 1024 * 1024, 'pt-BR')).toBe('25 MB');
  });

  it('makes a thumbnail only of an image it checked, and lets it go with the file', async () => {
    const { connection: server } = connection(LIMITS, () => new Promise(() => undefined));
    const made = { create: vi.fn(() => 'blob:thumb'), revoke: vi.fn() };
    const uploads = new ChannelUploads(server, made);
    const header = new Uint8Array(33);
    header.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 73, 72, 68, 82]);
    new DataView(header.buffer).setUint32(16, 4);
    new DataView(header.buffer).setUint32(20, 3);
    uploads.add(1, [new File([header], 'photo.png'), new File(['<svg/>'], 'evil.png')]);
    await flush();
    await flush();
    expect(uploads.get(1).map((u) => u.preview)).toEqual(['blob:thumb', undefined]);
    uploads.remove(1, (uploads.get(1)[0] as Upload).localId);
    expect(made.revoke).toHaveBeenCalledWith('blob:thumb');
    uploads.remove(1, 'upload-unknown');
    expect(uploads.get(1)).toHaveLength(1);
  });

  it('only warns when deleting a removed upload fails', async () => {
    const { connection: server, fake } = connection(LIMITS, () =>
      Promise.resolve({ ok: true, value: stored(5) }),
    );
    fake.rest.request.mockImplementation(() => Promise.reject(new Error('offline')));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const uploads = new ChannelUploads(server, urls);
    uploads.add(1, [file()]);
    await flush();
    uploads.remove(1, (uploads.get(1)[0] as Upload).localId);
    await flush();
    expect(warn).toHaveBeenCalled();
    uploads.restore(1, []);
    expect(uploads.get(1)).toEqual([]);
  });

  it('ignores the answer of an upload removed while it ran, and survives a rejected one', async () => {
    let answer: (result: RestResult<unknown>) => void = () => undefined;
    const { connection: server, fake } = connection(
      LIMITS,
      () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
    );
    const uploads = new ChannelUploads(server, urls);
    uploads.add(1, [file()]);
    uploads.remove(1, (uploads.get(1)[0] as Upload).localId);
    answer({ ok: true, value: stored(6) });
    await flush();
    expect(uploads.get(1)).toEqual([]);
    expect(fake.rest.request).not.toHaveBeenCalled();
    fake.rest.sendFile.mockImplementation(() => Promise.reject(new Error('socket hang up')));
    uploads.add(1, [file()]);
    await flush();
    expect(uploads.get(1)[0]).toMatchObject({ state: 'failed', problem: 'network' });
  });
});
