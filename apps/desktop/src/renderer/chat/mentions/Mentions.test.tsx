import { build } from '@partycast/testing';
import { act, fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import {
  type Answer,
  chatMessage,
  connectChat,
  ME,
  type Request,
  settle,
} from '../../test-support/chat';

const composer = (name = 'Message #general') =>
  screen.getByRole('textbox', { name }) as HTMLTextAreaElement;
/** Types `text`, which leaves the caret at its end, as the member would. */
const type = (field: HTMLTextAreaElement, text: string) =>
  fireEvent.change(field, { target: { value: text } });
const sent = (requests: readonly Request[]) =>
  requests.filter((request) => request.method === 'POST').map((request) => request.body);
const failSends = (request: Request): Answer | undefined =>
  request.method === 'POST' ? { status: 500, body: { error: 'internal' } } : undefined;

const members = [
  ME,
  build('Member', { id: 2, nickname: 'Bruno', role: 'member' }),
  build('Member', { id: 3, nickname: 'Bruna', role: 'member' }),
  build('Member', { id: 4, nickname: 'Carla', role: 'member' }),
];

describe('mention suggestions', () => {
  it('suggest members for @, move with the arrows, and insert a mention sent as <@id>', async () => {
    const { api } = await connectChat({ members, messages: [chatMessage(1, { authorId: 3 })] });
    api.answer(failSends);
    type(composer(), 'hi @br');
    const list = screen.getByRole('listbox', { name: 'Members to mention' });
    const options = within(list).getAllByRole('option');
    expect(options.map((option) => option.textContent)).toEqual(['BBruna', 'BBruno']);
    expect(options[0]?.getAttribute('aria-selected')).toBe('true');
    expect(composer().getAttribute('aria-autocomplete')).toBe('list');
    expect(composer().getAttribute('aria-controls')).toBe(list.id);
    expect(composer().getAttribute('aria-activedescendant')).toBe(options[0]?.id);
    expect(document.querySelector('.composer [aria-live="polite"]')?.textContent).toMatch(
      /^2 members match/,
    );
    fireEvent.keyDown(composer(), { key: 'ArrowDown' });
    expect(composer().getAttribute('aria-activedescendant')).toBe(options[1]?.id);
    fireEvent.keyDown(composer(), { key: 'ArrowUp' });
    fireEvent.keyDown(composer(), { key: 'ArrowUp' });
    fireEvent.keyDown(composer(), { key: 'Enter' });
    expect(composer().value).toBe('hi @Bruno ');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(composer().getAttribute('aria-activedescendant')).toBeNull();
    type(composer(), 'hi @Bruno and @ca');
    fireEvent.keyDown(composer(), { key: 'Tab' });
    type(composer(), 'hi @Bruno and @Carla, but not @Bruna typed by hand');
    fireEvent.keyDown(composer(), { key: 'Enter' });
    await settle();
    expect(sent(api.requests)).toEqual([
      { content: 'hi <@2> and <@4>, but not @Bruna typed by hand' },
    ]);
  });

  it('show the mentions of a message still on its way as names, offline too', async () => {
    const { socket } = await connectChat({ members, messages: [chatMessage(1)] });
    await act(async () => socket.closeWith(1006));
    type(composer(), 'hi @br');
    fireEvent.keyDown(composer(), { key: 'Enter' });
    expect(composer().value).toBe('hi @Bruno ');
    type(composer(), 'hi @Bruno and <@99>, `<@2>`');
    fireEvent.keyDown(composer(), { key: 'Enter' });
    const pending = document.querySelector('.message--pending .message__content');
    expect(pending?.textContent).toBe('hi @Bruno and <@99>, <@2>');
    expect(pending?.querySelector('.mention')?.textContent).toBe('@Bruno');
  });

  it('leave Enter and Tab to an input method while it composes', async () => {
    await connectChat({ members, messages: [chatMessage(1)] });
    type(composer(), '@br');
    fireEvent.keyDown(composer(), { key: 'Enter', isComposing: true });
    fireEvent.keyDown(composer(), { key: 'Tab', isComposing: true });
    expect(composer().value).toBe('@br');
    expect(screen.getByRole('listbox')).toBeDefined();
  });

  it('tell members with the same nickname apart, and mention the one chosen', async () => {
    const twins = [
      ...members,
      build('Member', { id: 5, nickname: 'Rafa', role: 'member' }),
      build('Member', { id: 6, nickname: 'Rafa', role: 'moderator' }),
    ];
    const { api } = await connectChat({ members: twins, messages: [chatMessage(1)] });
    api.answer(failSends);
    type(composer(), '@ra');
    const options = within(screen.getByRole('listbox')).getAllByRole('option');
    expect(options.map((option) => option.textContent)).toEqual(['RRafa#5', 'RRafa#6']);
    expect(options[1]?.getAttribute('aria-label')).toBe('Rafa, #6');
    fireEvent.keyDown(composer(), { key: 'Enter' });
    type(composer(), '@Rafa and @ra');
    fireEvent.keyDown(composer(), { key: 'ArrowDown' });
    fireEvent.keyDown(composer(), { key: 'Enter' });
    expect(composer().value).toBe('@Rafa and @Rafa ');
    fireEvent.keyDown(composer(), { key: 'Enter' });
    await settle();
    expect(sent(api.requests)).toEqual([{ content: '<@5> and <@6> ' }]);
  });

  it('take a click without leaving the composer, and close on Escape without cancelling a reply', async () => {
    await connectChat({ members, messages: [chatMessage(1)] });
    fireEvent.click(screen.getAllByRole('button', { name: 'Reply' })[0] as HTMLElement);
    type(composer(), '@');
    expect(within(screen.getByRole('listbox')).getAllByRole('option')).toHaveLength(3);
    fireEvent.keyDown(composer(), { key: 'Escape' });
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(document.querySelector('.reply-bar')).not.toBeNull();
    fireEvent.keyDown(composer(), { key: 'ArrowDown' });
    type(composer(), '@C');
    expect(screen.queryByRole('listbox')).toBeNull();
    type(composer(), 'x @C');
    const option = screen.getByRole('option', { name: 'Carla' });
    fireEvent.mouseDown(option);
    expect(composer().value).toBe('x @Carla ');
    composer().setSelectionRange(0, 0);
    fireEvent.select(composer());
    expect(screen.queryByRole('listbox')).toBeNull();
    fireEvent.keyDown(composer(), { key: 'Escape' });
    expect(document.querySelector('.reply-bar')).toBeNull();
  });

  it('show a message’s mentions by name while editing, and save them as <@id>', async () => {
    const own = chatMessage(1, { authorId: 1, content: 'ask <@2> about <@9>', mentions: [2] });
    const { api } = await connectChat({ members, messages: [own] });
    api.answer((request) =>
      request.method === 'PATCH' ? { status: 500, body: { error: 'internal' } } : undefined,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    const editor = composer('Edit message');
    expect(editor.value).toBe('ask @Bruno about <@9>');
    type(editor, 'ask @Bruno and @car');
    fireEvent.keyDown(editor, { key: 'Enter' });
    expect(editor.value).toBe('ask @Bruno and @Carla ');
    fireEvent.keyDown(editor, { key: 'Enter' });
    await settle();
    const patch = api.requests.find((request) => request.method === 'PATCH');
    expect(patch?.body).toEqual({ content: 'ask <@2> and <@4> ' });
  });

  it('speak Brazilian Portuguese', async () => {
    await connectChat({ locale: 'pt-BR', members, messages: [chatMessage(1)] });
    type(composer('Mensagem em #general'), '@b');
    expect(screen.getByRole('listbox', { name: 'Membros para mencionar' })).toBeDefined();
    expect(document.querySelector('.composer [aria-live="polite"]')?.textContent).toMatch(
      /^2 membros encontrados/,
    );
  });
});

describe('drafts', () => {
  it('keep each channel’s text, mentions and reply across channel switches', async () => {
    const general = build('Channel', { id: 1, name: 'general', kind: 'text', position: 0 });
    const clips = build('Channel', { id: 2, name: 'clips', kind: 'text', position: 1 });
    const { api } = await connectChat({
      members,
      channels: [general, clips],
      messages: [chatMessage(1)],
    });
    api.answer(failSends);
    fireEvent.click(screen.getByRole('button', { name: 'Reply' }));
    type(composer(), 'later @br');
    fireEvent.keyDown(composer(), { key: 'Enter' });
    fireEvent.click(screen.getByRole('button', { name: 'Mention' }));
    fireEvent.click(screen.getByRole('button', { name: /^clips/ }));
    await settle();
    expect(composer('Message #clips').value).toBe('');
    expect(document.querySelector('.reply-bar')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /^general/ }));
    await settle();
    expect(composer().value).toBe('later @Bruno ');
    expect(document.querySelector('.reply-bar')?.textContent).toContain('Replying to Bruno');
    expect(screen.getByRole('button', { name: 'Mention' }).getAttribute('aria-pressed')).toBe(
      'false',
    );
    fireEvent.keyDown(composer(), { key: 'Enter' });
    await settle();
    expect(sent(api.requests)).toEqual([{ content: 'later <@2> ', replyTo: 1 }]);
    fireEvent.click(screen.getByRole('button', { name: /^clips/ }));
    fireEvent.click(screen.getByRole('button', { name: /^general/ }));
    await settle();
    expect(composer().value).toBe('');
  });
});

describe('replies that cannot be sent', () => {
  const badRequest = (request: Request): Answer | undefined =>
    request.method === 'POST' ? { status: 400, body: { error: 'bad_request' } } : undefined;

  it('flag a reply whose message was deleted, and send without it', async () => {
    const { api, push } = await connectChat({
      members,
      messages: [chatMessage(1), chatMessage(2)],
    });
    api.answer(failSends);
    fireEvent.click(
      within(document.querySelector('[data-key="message-1"]') as HTMLElement).getByRole('button', {
        name: 'Reply',
      }),
    );
    await push({ type: 'messageDeleted', channelId: 1, messageId: 1 });
    expect(document.querySelector('.reply-bar')?.textContent).toContain(
      'The message you were replying to was deleted.',
    );
    expect(screen.queryByRole('button', { name: 'Mention' })).toBeNull();
    type(composer(), 'still sending');
    fireEvent.keyDown(composer(), { key: 'Enter' });
    await settle();
    expect(sent(api.requests)).toEqual([{ content: 'still sending' }]);
  });

  it('bring a refused message back to the composer with the error, not as a retry', async () => {
    const { api } = await connectChat({ members, messages: [chatMessage(1)] });
    api.answer(badRequest);
    fireEvent.click(screen.getByRole('button', { name: 'Reply' }));
    type(composer(), 'hi @br');
    fireEvent.keyDown(composer(), { key: 'Enter' });
    fireEvent.keyDown(composer(), { key: 'Enter' });
    await settle();
    expect(composer().value).toBe('hi @Bruno ');
    expect(document.querySelector('.reply-bar')?.textContent).toContain('Replying to Bruno');
    expect(screen.getByRole('alert').textContent).toMatch(
      /^Not sent\. The server rejected the request/,
    );
    expect(document.querySelector('.message--pending')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
    type(composer(), 'hi @Bruno again');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('keep a refused message in place without Retry when the composer holds something else', async () => {
    const { api } = await connectChat({ members, messages: [chatMessage(1)] });
    let refuse: (answer: Answer) => void = () => undefined;
    api.answer((request) =>
      request.method === 'POST'
        ? new Promise<Answer>((resolve) => {
            refuse = resolve;
          })
        : undefined,
    );
    type(composer(), 'first');
    fireEvent.keyDown(composer(), { key: 'Enter' });
    type(composer(), 'second thoughts');
    await settle();
    await act(async () => refuse({ status: 400, body: { error: 'bad_request' } }));
    await settle();
    expect(composer().value).toBe('second thoughts');
    expect(document.querySelector('.message--failed')?.textContent).toContain('first');
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }));
    expect(document.querySelector('.message--failed')).toBeNull();
  });
});
