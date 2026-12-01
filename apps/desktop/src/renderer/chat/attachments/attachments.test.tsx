// Attachments in a channel (ADR 0025): attaching, uploading and sending files from the
// composer, and showing the files of messages, against the fake server of
// test-support/chat.tsx.

import type { Attachment, Message } from '@partycast/protocol';
import { build } from '@partycast/testing';
import { act, fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { chatMessage, connectChat, type Override, settle } from '../../test-support/chat';
import { ORIGIN } from '../../test-support/render';

const LIMITS = { maxFileSize: 1024, maxFilesPerMessage: 2 };

const composer = () => screen.getByRole('textbox', { name: 'Message #general' });
const picker = () => screen.getByTestId('attach-input');
const pick = (...files: File[]) => fireEvent.change(picker(), { target: { files } });
const text = (name: string, body = 'hello') => new File([body], name, { type: 'text/plain' });

/** A server that takes files, stores each upload as attachment `id`, and answers sends. */
function takesFiles(stored: (name: string) => Attachment): Override {
  return (request) => {
    if (request.path === '/server') {
      return { status: 200, body: { attachments: LIMITS } };
    }
    if (request.method === 'POST' && request.path === '/channels/1/attachments') {
      return { status: 201, body: stored(request.query.get('name') ?? '') };
    }
    if (request.method === 'POST' && request.path === '/channels/1/messages') {
      const body = request.body as { content: string; attachments?: number[] };
      const message = chatMessage(500, { authorId: 1 });
      return { status: 201, body: { ...message, content: body.content } };
    }
    return undefined;
  };
}

function file(id: number, name: string, overrides: Partial<Attachment> = {}): Attachment {
  return build('Attachment', {
    id,
    name,
    mediaType: 'text/plain',
    size: 5,
    width: undefined,
    height: undefined,
    ...overrides,
  });
}

describe('attaching files in the composer', () => {
  it('uploads a picked file and sends it with the message, even without text', async () => {
    const { api } = await connectChat({ answer: takesFiles((name) => file(31, name)) });
    pick(text('notes.txt'));
    await settle();
    const strip = screen.getByRole('list', { name: 'Files to send' });
    expect(within(strip).getByText('notes.txt')).toBeTruthy();
    fireEvent.keyDown(composer(), { key: 'Enter' });
    await settle();
    const sent = api.requests.find((r) => r.method === 'POST' && r.path.endsWith('/messages'));
    expect(sent?.body).toEqual({ content: '', attachments: [31] });
    expect(screen.queryByRole('list', { name: 'Files to send' })).toBeNull();
    expect(api.requests.some((r) => r.query.get('name') === 'notes.txt')).toBe(true);
  });

  it('explains a file over the limits before uploading it', async () => {
    const { api } = await connectChat({ answer: takesFiles((name) => file(1, name)) });
    pick(text('big.bin', 'x'.repeat(2000)), text('a.txt'), text('b.txt'));
    await settle();
    expect(screen.getByText(/Larger than this server accepts \(1 kB\)/)).toBeTruthy();
    expect(screen.getByText('A message on this server carries at most 2 files.')).toBeTruthy();
    const uploads = api.requests.filter((r) => r.path === '/channels/1/attachments');
    expect(uploads.map((r) => r.query.get('name'))).toEqual(['a.txt']);
    fireEvent.keyDown(composer(), { key: 'Enter' });
    expect(screen.getByRole('alert').textContent).toMatch(/could not be uploaded/);
  });

  it('removing a file deletes the upload from the server', async () => {
    const { api } = await connectChat({ answer: takesFiles((name) => file(7, name)) });
    pick(text('oops.txt'));
    await settle();
    fireEvent.click(screen.getByRole('button', { name: 'Remove oops.txt' }));
    await settle();
    expect(api.requests.some((r) => r.method === 'DELETE' && r.path === '/attachments/7')).toBe(
      true,
    );
    expect(screen.queryByText('oops.txt')).toBeNull();
  });

  it('attaches dropped and pasted files, and offers nothing on a server without files', async () => {
    const { container } = await connectChat({ answer: takesFiles((name) => file(2, name)) });
    const main = container.querySelector('main.chat') as HTMLElement;
    const files = [text('dropped.txt')];
    fireEvent.dragEnter(main, { dataTransfer: { types: ['Files'], files } });
    fireEvent.dragOver(main, { dataTransfer: { types: ['Files'], files } });
    expect(screen.getByText('Drop files to attach them')).toBeTruthy();
    fireEvent.drop(main, { dataTransfer: { types: ['Files'], files } });
    fireEvent.paste(composer(), { clipboardData: { files: [text('pasted.txt')] } });
    await settle();
    expect(screen.getByText('dropped.txt')).toBeTruthy();
    expect(screen.getByText('pasted.txt')).toBeTruthy();
  });

  it('shows no attach button where the server takes no files', async () => {
    await connectChat();
    expect(screen.queryByRole('button', { name: 'Attach files' })).toBeNull();
  });
});

/** A PNG header of `width` × `height`: all the client reads before showing one. */
function pngHeader(width: number, height: number): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(33);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 73, 72, 68, 82]);
  new DataView(bytes.buffer).setUint32(16, width);
  new DataView(bytes.buffer).setUint32(20, height);
  return bytes;
}

function withFiles(attachments: Attachment[]): Message {
  return { ...chatMessage(10), attachments };
}

describe('files in messages', () => {
  it('shows an image the client checked, and a disguised one as a file to save', async () => {
    const photo = file(1, 'photo.png', { mediaType: 'image/png', width: 4, height: 3, size: 33 });
    const fake = file(2, 'fake.png', { mediaType: 'image/png', width: 4, height: 3, size: 30 });
    const blobs: Record<string, Blob> = {
      '/attachments/1': new Blob([pngHeader(4, 3)]),
      '/attachments/2': new Blob(['<svg onload="alert(1)"/>']),
    };
    await connectChat({
      messages: [withFiles([photo, fake])],
      answer: (request) => {
        const blob = blobs[request.path];
        return blob ? { status: 200, body: blob } : undefined;
      },
    });
    await settle();
    expect(screen.getByRole('img', { name: 'Image: photo.png' }).getAttribute('src')).toBe(
      'blob:picture',
    );
    expect(screen.queryByRole('img', { name: 'Image: fake.png' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Save fake.png' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Open photo.png' }));
    expect(screen.getByRole('dialog', { name: 'photo.png' })).toBeTruthy();
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog', { name: 'photo.png' })).toBeNull();
  });

  it('saves a file through the main process, with a sanitized name shown as text', async () => {
    const report = file(5, 'report<1>\u202e.pdf', { mediaType: 'application/pdf', size: 2048 });
    const { services } = await connectChat({ messages: [withFiles([report])] });
    const name = 'report_1_.pdf';
    expect(screen.getByText(name)).toBeTruthy();
    expect(screen.getByText('2 kB')).toBeTruthy();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: `Save ${name}` }));
    });
    expect(services.bridge.attachments.save).toHaveBeenCalledWith({
      origin: ORIGIN,
      id: 5,
      name,
      token: 't',
    });
    expect(screen.getByText(`Saved ${name}.`).getAttribute('role')).toBe('status');
  });

  it('says why a save failed', async () => {
    const notes = file(6, 'notes.txt');
    const { services } = await connectChat({ messages: [withFiles([notes])] });
    services.bridge.attachments.save.mockResolvedValue({ ok: false, reason: 'not_found' });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save notes.txt' }));
    });
    expect(screen.getByRole('alert').textContent).toMatch(/Could not save notes.txt/);
  });
});
