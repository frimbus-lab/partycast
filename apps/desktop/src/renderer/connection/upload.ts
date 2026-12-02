// Uploads with progress (ADR 0025): `fetch` cannot report how much of a body went out,
// so files go through XMLHttpRequest. The answer is read as text, like every other
// answer, and an abort or network error rejects as `fetch` would.

import type { HttpResponse, UploadPort } from './ports';

/** The parts of XMLHttpRequest an upload uses, so tests can pass a double. */
export type UploadRequest = Pick<
  XMLHttpRequest,
  | 'open'
  | 'setRequestHeader'
  | 'send'
  | 'abort'
  | 'getResponseHeader'
  | 'status'
  | 'responseText'
  | 'upload'
  | 'onload'
  | 'onerror'
  | 'onabort'
>;

export function xhrUpload(create: () => UploadRequest): UploadPort {
  return (url, init) =>
    new Promise<HttpResponse>((resolve, reject) => {
      const request = create();
      request.open(init.method, url);
      for (const [name, value] of Object.entries(init.headers)) {
        request.setRequestHeader(name, value);
      }
      request.upload.onprogress = (event) => init.onProgress(event.loaded);
      request.onload = () =>
        resolve({
          status: request.status,
          headers: { get: (name) => request.getResponseHeader(name) },
          text: () => Promise.resolve(request.responseText),
        });
      request.onerror = () => reject(new TypeError('The upload failed'));
      request.onabort = () => reject(new DOMException('The upload was cancelled', 'AbortError'));
      init.signal?.addEventListener('abort', () => request.abort(), { once: true });
      request.send(init.body ?? null);
    });
}
