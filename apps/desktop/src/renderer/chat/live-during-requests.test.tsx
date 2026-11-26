// Messages that arrive while a page request is out must not be lost when the page lands.

import { describe, expect, it } from 'vitest';

import { type Answer, chatMessage, connectChat, type Request, settle } from '../test-support/chat';

/** An answer the test releases when it chooses. */
function held() {
  let release: (answer: Answer) => void = () => undefined;
  const answer = new Promise<Answer>((resolve) => {
    release = resolve;
  });
  return { answer, release };
}

const texts = () =>
  [...document.querySelectorAll('.message .md')].map((node) => node.textContent ?? '');

describe('messages that arrive during a page request', () => {
  it('keeps a message that arrives while the channel opens', async () => {
    const page = held();
    const { push } = await connectChat({
      messages: [chatMessage(1), chatMessage(2)],
      answer: (request: Request) =>
        request.path === '/channels/1/messages' && request.method === 'GET'
          ? page.answer
          : undefined,
    });
    await push({ type: 'messageCreated', message: chatMessage(3) });
    page.release({ status: 200, body: [chatMessage(1), chatMessage(2)] });
    await settle();
    expect(texts()).toEqual(['message 1', 'message 2', 'message 3']);
  });

  it('keeps a message that arrives while the newest page loads, away from the live end', async () => {
    const all = Array.from({ length: 60 }, (_, n) => chatMessage(n + 1));
    const newer = held();
    const { push } = await connectChat({
      messages: all,
      readStates: [{ channelId: 1, mentions: 0 }],
      // The page after 50 reaches the live end; it was answered before 61 was sent.
      answer: (request: Request) =>
        request.query.get('after') === '50' ? newer.answer : undefined,
    });
    expect(texts()).toHaveLength(50);
    await push({ type: 'messageCreated', message: chatMessage(61) });
    newer.release({ status: 200, body: all.slice(50) });
    await settle();
    expect(texts().at(-1)).toBe('message 61');
    expect(texts()).toHaveLength(61);
  });

  it('applies edits and deletions that arrive during the request to the new page', async () => {
    const page = held();
    const { push } = await connectChat({
      messages: [chatMessage(1), chatMessage(2)],
      answer: (request: Request) =>
        request.path === '/channels/1/messages' && request.method === 'GET'
          ? page.answer
          : undefined,
    });
    await push({ type: 'messageUpdated', message: chatMessage(1, { content: 'edited' }) });
    await push({ type: 'messageDeleted', channelId: 1, messageId: 2 });
    page.release({ status: 200, body: [chatMessage(1), chatMessage(2)] });
    await settle();
    expect(texts()).toEqual(['edited']);
  });
});
