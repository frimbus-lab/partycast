// What attaching files does when things go wrong (ADR 0025, Principle 5): a full server,
// a server out of reach, a message the server refuses, files queued behind others, what
// a screen reader hears, drags that carry no files, a save that cannot happen, and the
// icon each kind of file gets.

import type { Attachment, AttachmentLimits, Message } from '@partycast/protocol';
import { build } from '@partycast/testing';
import { act, fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import {
  type Answer,
  chatMessage,
  connectChat,
  type Override,
  settle,
} from '../../test-support/chat';

const composer = () => screen.getByRole('textbox', { name: 'Message #general' });
const strip = () => screen.getByRole('list', { name: 'Files to send' });
const pick = (...files: File[]) =>
  fireEvent.change(screen.getByTestId('attach-input'), { target: { files } });
const text = (name: string) => new File(['hello'], name, { type: 'text/plain' });

function stored(id: number, name: string): Attachment {
  return build('Attachment', {
    id,
    name,
    mediaType: 'text/plain',
    size: 5,
    width: undefined,
    height: undefined,
  });
}

/**
 * A server that takes files with `limits`, answers each upload with `upload`, or
 * `stored` when it gives nothing, and each send with `send`, or a created message.
 */
function server(options: {
  limits?: AttachmentLimits;
  upload?: (name: string) => Answer | Promise<Answer> | undefined;
  send?: () => Answer | undefined;
}): Override {
  let ids = 0;
  return (request) => {
    if (request.path === '/server') {
      const attachments = options.limits ?? { maxFileSize: 1024, maxFilesPerMessage: 10 };
      return { status: 200, body: { attachments } };
    }
    if (request.method === 'POST' && request.path === '/channels/1/attachments') {
      const name = request.query.get('name') ?? '';
      ids += 1;
      return options.upload?.(name) ?? { status: 201, body: stored(ids, name) };
    }
    if (request.method === 'POST' && request.path === '/channels/1/messages') {
      return options.send?.() ?? { status: 201, body: chatMessage(500, { authorId: 1 }) };
    }
    return undefined;
  };
}

describe('attaching files when things go wrong', () => {
  it('explains a full server in words to take to the host', async () => {
    const full = { status: 507, body: { error: 'storage_full', message: '' } };
    await connectChat({ answer: server({ upload: () => full }) });
    pick(text('clip.txt'));
    await settle();
    expect(within(strip()).getByText(/no room for more files\. Ask its host/)).toBeTruthy();
    expect(within(strip()).queryByRole('button', { name: 'Retry clip.txt' })).toBeNull();
  });

  it('offers to retry a file that could not reach the server, and says when it is up', async () => {
    let reachable = false;
    const down = { status: 502, body: '<html>Bad gateway</html>' };
    await connectChat({ answer: server({ upload: () => (reachable ? undefined : down) }) });
    pick(text('notes.txt'));
    await settle();
    expect(within(strip()).getByText(/Could not reach the server/)).toBeTruthy();
    expect(screen.getByRole('log', { name: 'Files to send' }).textContent).toContain(
      'notes.txt was not uploaded.',
    );
    reachable = true;
    fireEvent.click(screen.getByRole('button', { name: 'Retry notes.txt' }));
    await settle();
    expect(within(strip()).getByText('Ready to send')).toBeTruthy();
    expect(screen.getByRole('log', { name: 'Files to send' }).textContent).toContain(
      'notes.txt is uploaded.',
    );
    fireEvent.keyDown(composer(), { key: 'Enter' });
    await settle();
    expect(screen.queryByRole('list', { name: 'Files to send' })).toBeNull();
  });

  it('gives a refused message its files back, and says a removed one is gone', async () => {
    const refused = { status: 400, body: { error: 'invalid_attachment', message: '' } };
    const { api } = await connectChat({ answer: server({ send: () => refused }) });
    pick(text('kept.txt'));
    await settle();
    fireEvent.change(composer(), { target: { value: 'with a file' } });
    fireEvent.keyDown(composer(), { key: 'Enter' });
    await settle();
    expect(within(strip()).getByText('kept.txt')).toBeTruthy();
    expect((composer() as HTMLTextAreaElement).value).toBe('with a file');
    expect(screen.getByRole('alert').textContent).toMatch(/could not be sent with it/);
    const sends = api.requests.filter(
      (r) => r.path === '/channels/1/messages' && r.method === 'POST',
    );
    expect(sends).toHaveLength(1);
  });

  it('keeps files waiting behind the uploads already running, and asks to wait for them', async () => {
    const hold = new Promise<Answer>(() => undefined);
    await connectChat({ answer: server({ upload: () => hold }) });
    pick(text('1.txt'), text('2.txt'), text('3.txt'), text('4.txt'));
    await settle();
    expect(within(strip()).getByText('Waiting to upload')).toBeTruthy();
    expect(within(strip()).getAllByRole('progressbar')).toHaveLength(3);
    fireEvent.keyDown(composer(), { key: 'Enter' });
    expect(screen.getByRole('alert').textContent).toBe(
      'Wait for the files to finish uploading, then send.',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Remove 4.txt' }));
    expect(screen.getByRole('log', { name: 'Files to send' }).textContent).toContain(
      '4.txt removed.',
    );
  });

  it('ignores drags and picks that carry no files', async () => {
    const { container } = await connectChat({ answer: server({}) });
    const main = container.querySelector('main.chat') as HTMLElement;
    fireEvent.dragEnter(main, { dataTransfer: { types: ['text/plain'], files: [] } });
    fireEvent.dragOver(main, { dataTransfer: { types: ['text/plain'], files: [] } });
    expect(screen.queryByText('Drop files to attach them')).toBeNull();
    fireEvent.drop(main, { dataTransfer: { types: ['text/plain'], files: [] } });
    pick();
    const files = { types: ['Files'], files: [] };
    fireEvent.dragEnter(main, { dataTransfer: files });
    fireEvent.dragEnter(composer(), { dataTransfer: files });
    fireEvent.dragOver(composer(), { dataTransfer: files });
    expect(screen.getByText('Drop files to attach them')).toBeTruthy();
    fireEvent.dragLeave(composer(), { dataTransfer: files });
    expect(screen.getByText('Drop files to attach them')).toBeTruthy();
    fireEvent.dragLeave(main, { dataTransfer: files });
    expect(screen.queryByText('Drop files to attach them')).toBeNull();
    fireEvent.dragLeave(main, { dataTransfer: { types: ['text/plain'], files: [] } });
    expect(screen.queryByRole('list', { name: 'Files to send' })).toBeNull();
  });

  it('takes no dropped files on a server that takes none', async () => {
    const { container } = await connectChat();
    const main = container.querySelector('main.chat') as HTMLElement;
    const files = [text('nope.txt')];
    fireEvent.dragEnter(main, { dataTransfer: { types: ['Files'], files } });
    fireEvent.dragOver(main, { dataTransfer: { types: ['Files'], files } });
    expect(screen.queryByText('Drop files to attach them')).toBeNull();
    fireEvent.drop(main, { dataTransfer: { types: ['Files'], files } });
    fireEvent.paste(composer(), { clipboardData: { files } });
    await settle();
    expect(screen.queryByText('nope.txt')).toBeNull();
  });
});

describe('files in messages, when saving fails', () => {
  const withFiles = (attachments: Attachment[]): Message => ({ ...chatMessage(10), attachments });

  it('says why a file cannot be saved when the session cannot be renewed', async () => {
    const file = stored(3, 'notes.txt');
    const { connection, services } = await connectChat({ messages: [withFiles([file])] });
    connection.rest.token = () => Promise.resolve({ ok: false, reason: 'unreachable' });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save notes.txt' }));
    });
    expect(screen.getByRole('alert').textContent).toMatch(
      /Could not save notes.txt: Could not reach/,
    );
    expect(services.bridge.attachments.save).not.toHaveBeenCalled();
  });

  it('says nothing when the person cancels the save dialog', async () => {
    const file = stored(4, 'notes.txt');
    const { services } = await connectChat({ messages: [withFiles([file])] });
    services.bridge.attachments.save.mockResolvedValue({ ok: false, reason: 'cancelled' });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save notes.txt' }));
    });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByText('Saved notes.txt.')).toBeNull();
  });

  it('draws each kind of file after what the server found it to be', async () => {
    const kinds = ['video/mp4', 'audio/ogg', 'application/zip', 'application/pdf', 'image/png'];
    const files = kinds.map((mediaType, index) => ({
      ...stored(10 + index, `file-${index}`),
      mediaType,
    }));
    await connectChat({ messages: [withFiles(files)] });
    const icons = [...document.querySelectorAll('.attachment-chip__icon svg')].map((icon) =>
      [...icon.classList].find((name) => name.startsWith('lucide-file')),
    );
    expect(icons).toEqual([
      'lucide-file-video-camera',
      'lucide-file-music',
      'lucide-file-archive',
      'lucide-file-text',
      'lucide-file-image',
    ]);
  });
});

describe('the rest of the attachment controls', () => {
  it('opens the file picker from the attach button', async () => {
    await connectChat({ answer: server({}) });
    const input = screen.getByTestId('attach-input') as HTMLInputElement;
    let opened = 0;
    input.addEventListener('click', () => {
      opened += 1;
    });
    fireEvent.click(screen.getByRole('button', { name: 'Attach files' }));
    expect(opened).toBe(1);
  });

  it('says a file the server would not take was refused, and offers to try again', async () => {
    const forbidden = { status: 403, body: { error: 'forbidden', message: '' } };
    await connectChat({ answer: server({ upload: () => forbidden }) });
    pick(text('locked.txt'));
    await settle();
    expect(within(strip()).getByText(/did not take this file/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Retry locked.txt' })).toBeTruthy();
  });

  it('says a save that could not start failed', async () => {
    const file = stored(8, 'notes.txt');
    const withFile: Message = { ...chatMessage(10), attachments: [file] };
    const { services } = await connectChat({ messages: [withFile] });
    services.bridge.attachments.save.mockRejectedValue(new Error('IPC gone'));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save notes.txt' }));
    });
    expect(screen.getByRole('alert').textContent).toMatch(/Could not save notes.txt/);
  });
});
