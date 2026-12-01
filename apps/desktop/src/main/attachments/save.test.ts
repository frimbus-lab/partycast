import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { type SavePorts, saveAttachment } from './save';

const ORIGIN = 'https://amigos.example';
const request = { origin: ORIGIN, id: 7, name: '../../evil‮gnp.exe', token: 'secret' };

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'partycast-save-'));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

function ports(
  body: ConstructorParameters<typeof Response>[0],
  status = 200,
): SavePorts & { asked: string[] } {
  const asked: string[] = [];
  return {
    asked,
    joined: (origin) => origin === ORIGIN,
    choosePath: (name) => {
      asked.push(name);
      return Promise.resolve(join(dir, name));
    },
    fetch: vi.fn((_url: string) => Promise.resolve(new Response(body, { status }))),
  };
}

describe('saving an attachment (ADR 0025)', () => {
  it('suggests a sanitized name and streams the file there', async () => {
    const save = ports('the bytes');
    await expect(saveAttachment(request, save)).resolves.toEqual({ ok: true, value: null });
    expect(save.asked).toEqual(['evilgnp.exe']);
    expect(save.fetch).toHaveBeenCalledWith(`${ORIGIN}/api/v1/attachments/7`, {
      headers: { authorization: 'Bearer secret' },
    });
    expect(await readFile(join(dir, 'evilgnp.exe'), 'utf8')).toBe('the bytes');
    expect(await readdir(dir)).toEqual(['evilgnp.exe']);
  });

  it('refuses servers this device has not joined and malformed requests', async () => {
    const save = ports('x');
    for (const bad of [
      { ...request, origin: 'https://elsewhere.example' },
      { ...request, id: 0 },
      { ...request, id: '7' },
      { ...request, token: 'two words' },
      { ...request, name: 'x'.repeat(5000) },
      null,
    ]) {
      await expect(saveAttachment(bad, save)).resolves.toEqual({
        ok: false,
        reason: 'invalid_request',
      });
    }
    expect(save.fetch).not.toHaveBeenCalled();
  });

  it('writes nothing when the person cancels or the server refuses', async () => {
    const cancelled = { ...ports('x'), choosePath: () => Promise.resolve(undefined) };
    await expect(saveAttachment(request, cancelled)).resolves.toMatchObject({
      reason: 'cancelled',
    });
    await expect(saveAttachment(request, ports('{}', 404))).resolves.toMatchObject({
      reason: 'not_found',
    });
    const down = { ...ports('x'), fetch: () => Promise.reject(new Error('offline')) };
    await expect(saveAttachment(request, down)).resolves.toMatchObject({ reason: 'unreachable' });
    expect(await readdir(dir)).toEqual([]);
  });

  it('leaves no partial file when the download breaks off', async () => {
    const broken = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array([1, 2, 3]));
        controller.error(new Error('connection reset'));
      },
    });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await expect(saveAttachment(request, ports(broken))).resolves.toMatchObject({
      reason: 'unexpected',
    });
    expect(await readdir(dir)).toEqual([]);
  });

  it('stops a download larger than any server allows, leaving nothing', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await expect(saveAttachment(request, ports('0123456789'), 4)).resolves.toMatchObject({
      reason: 'unexpected',
    });
    expect(await readdir(dir)).toEqual([]);
  });

  it('reports a server that answers without a body as unexpected', async () => {
    await expect(saveAttachment(request, ports(null, 204))).resolves.toMatchObject({
      reason: 'unexpected',
    });
  });
});
