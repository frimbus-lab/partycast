import { describe, expect, it, vi } from 'vitest';

import { type UploadRequest, xhrUpload } from './upload';

/** A double of XMLHttpRequest that records what the upload did. */
class FakeRequest {
  status = 0;
  responseText = '';
  upload: { onprogress: ((event: { loaded: number }) => void) | null } = { onprogress: null };
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;
  readonly headers = new Map<string, string>();
  opened: [string, string] | undefined;
  sent: unknown;
  open(method: string, url: string) {
    this.opened = [method, url];
  }
  setRequestHeader(name: string, value: string) {
    this.headers.set(name, value);
  }
  send(body: unknown) {
    this.sent = body;
  }
  abort() {
    this.onabort?.();
  }
  getResponseHeader(name: string) {
    return name === 'content-type' ? 'application/json' : null;
  }
}

const upload = (request: FakeRequest) => xhrUpload(() => request as unknown as UploadRequest);

describe('uploads with progress', () => {
  it('sends the body with its headers, reports progress and reads the answer', async () => {
    const request = new FakeRequest();
    const onProgress = vi.fn();
    const body = new Blob(['bytes']);
    const answer = upload(request)('https://a.example/x', {
      method: 'POST',
      headers: { authorization: 'Bearer t' },
      body,
      onProgress,
    });
    expect(request.opened).toEqual(['POST', 'https://a.example/x']);
    expect(request.headers.get('authorization')).toBe('Bearer t');
    expect(request.sent).toBe(body);
    request.upload.onprogress?.({ loaded: 3 });
    expect(onProgress).toHaveBeenCalledWith(3);
    Object.assign(request, { status: 201, responseText: '{"id":1}' });
    request.onload?.();
    const response = await answer;
    expect(response.status).toBe(201);
    expect(response.headers.get('content-type')).toBe('application/json');
    await expect(response.text()).resolves.toBe('{"id":1}');
  });

  it('rejects when cancelled or when the network fails', async () => {
    const controller = new AbortController();
    const cancelled = new FakeRequest();
    const init = { method: 'POST', headers: {}, onProgress: vi.fn() };
    const aborted = upload(cancelled)('https://a.example/x', {
      ...init,
      signal: controller.signal,
    });
    controller.abort();
    await expect(aborted).rejects.toThrow('cancelled');
    const failing = new FakeRequest();
    const failed = upload(failing)('https://a.example/x', init);
    failing.onerror?.();
    await expect(failed).rejects.toThrow('failed');
    expect(failing.sent).toBeNull();
  });
});
