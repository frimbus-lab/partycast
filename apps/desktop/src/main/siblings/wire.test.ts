import { describe, expect, it } from 'vitest';

import type { JsonResponse, ServerNetwork } from '../servers/network';
import { deleteInbox, listInbox, MAX_INBOX, postInbox } from './wire';

const ON = { origin: 'https://amigos.example.com', token: 't' };

function answering(answer: JsonResponse | Error): ServerNetwork {
  const send = () => (answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer));
  return { get: send, post: send, delete: send, send };
}

const error = (status: number, code: string) => ({ status, body: { error: code, message: '' } });

describe('the inbox endpoints', () => {
  it('posts, reading the id, and passes on refusals', async () => {
    const posted = { toKey: 2, sealed: 'AAAA', ...ON };
    expect(await postInbox(answering({ status: 201, body: { id: 5 } }), posted)).toEqual({
      ok: true,
      value: 5,
    });
    expect(await postInbox(answering({ status: 201, body: {} }), posted)).toMatchObject({
      reason: 'unexpected',
    });
    expect(await postInbox(answering(error(409, 'inbox_full')), posted)).toMatchObject({
      reason: 'inbox_full',
    });
    expect(await postInbox(answering(new Error('offline')), posted)).toMatchObject({
      reason: 'unreachable',
    });
  });

  it('lists at most what a key may hold, and refuses what is not a list', async () => {
    const many = Array.from({ length: MAX_INBOX + 5 }, (_, id) => ({ id, sealed: 'AAAA' }));
    const listed = await listInbox(answering({ status: 200, body: many }), ON);
    expect(listed.ok && listed.value).toHaveLength(MAX_INBOX);
    expect(await listInbox(answering({ status: 200, body: {} }), ON)).toMatchObject({ ok: false });
    expect(await listInbox(answering(new Error('offline')), ON)).toMatchObject({
      reason: 'unreachable',
    });
  });

  it('deletes, taking a message already gone as deleted', async () => {
    const request = { ...ON, id: 3 };
    expect(await deleteInbox(answering({ status: 204, body: undefined }), request)).toMatchObject({
      ok: true,
    });
    expect(await deleteInbox(answering(error(404, 'not_found')), request)).toMatchObject({
      ok: true,
    });
    expect(await deleteInbox(answering(error(500, 'internal')), request)).toMatchObject({
      reason: 'internal',
    });
    expect(await deleteInbox(answering(new Error('x')), request)).toMatchObject({ ok: false });
  });
});
