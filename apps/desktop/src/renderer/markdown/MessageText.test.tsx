import { build } from '@partycast/testing';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { I18nContext } from '../i18n/context';
import { createTranslator, type Locale } from '../i18n/translate';
import { inProcessHighlighting } from '../test-support/highlighting';
import { type Formatting, FormattingContext } from './formatting';
import { MessageText } from './MessageText';
import { HighlightingContext } from './useHighlight';

const NOW = Date.UTC(2026, 10, 26, 12, 0, 0);

function show(content: string, options: { mentions?: number[]; locale?: Locale } = {}) {
  const formatting: Formatting = {
    nickname: (id) => (id === 2 ? 'Bruno' : id === 1 ? 'Ana' : undefined),
    isMe: (id) => id === 1,
    openLink: vi.fn<(url: string) => void>(),
    now: () => NOW,
    timeZone: 'UTC',
  };
  const message = build('Message', { content, mentions: options.mentions ?? [] });
  const view = render(
    <I18nContext value={createTranslator(options.locale ?? 'en')}>
      <FormattingContext value={formatting}>
        <HighlightingContext value={inProcessHighlighting()}>
          <MessageText message={message} />
        </HighlightingContext>
      </FormattingContext>
    </I18nContext>,
  );
  return { ...view, formatting };
}

describe('MessageText', () => {
  it('renders paragraphs, line breaks and emphasis as elements', () => {
    const { container } = show('**bold** *it* ~~gone~~\nnext');
    const paragraph = container.querySelector('p.md-paragraph');
    expect(paragraph?.innerHTML).toBe('<strong>bold</strong> <em>it</em> <s>gone</s><br>next');
  });

  it('never interprets HTML in content', () => {
    const { container } = show('<img src=x onerror=alert(1)> <b>bold</b>');
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('b')).toBeNull();
    expect(container.textContent).toBe('<img src=x onerror=alert(1)> <b>bold</b>');
  });

  it('renders quotes, inline code and code blocks with their language', () => {
    const { container } = show('> quoted `x`\n```ts\nconst a = 1;\n```');
    expect(container.querySelector('blockquote.md-quote')?.textContent).toBe('quoted x');
    expect(container.querySelector('code.md-code')?.textContent).toBe('x');
    const block = container.querySelector('pre.md-pre');
    expect(block?.getAttribute('data-language')).toBe('ts');
    expect(block?.textContent).toBe('const a = 1;');
  });

  it('colours a code block in a language it knows, with token spans only', async () => {
    const { container } = show('```Ruby\ndef hi # greet\n  "hi".upcase\nend\n```');
    const block = container.querySelector('pre.md-pre');
    expect(block?.getAttribute('data-language')).toBe('Ruby');
    await waitFor(() => expect(block?.getAttribute('data-highlight')).toBe('done'));
    expect(block?.textContent).toBe('def hi # greet\n  "hi".upcase\nend');
    const tokens = [...(block?.querySelectorAll('span') ?? [])];
    expect(tokens.map((span) => [span.className, span.textContent])).toEqual(
      expect.arrayContaining([
        ['hljs-keyword', 'def'],
        ['hljs-comment', '# greet'],
        ['hljs-string', '"hi"'],
      ]),
    );
    expect(tokens.every((span) => /^hljs-[\w-]+( hljs-[\w-]+)*$/.test(span.className))).toBe(true);
  });

  it('shows code in a language it does not know plain, with its label', async () => {
    const { container } = show('```brainfuck\n+[>+<-]\n```\n```\nno language\n```');
    const [unknown, bare] = container.querySelectorAll('pre.md-pre');
    await waitFor(() => expect(unknown?.getAttribute('data-highlight')).toBe('plain'));
    expect(unknown?.getAttribute('data-language')).toBe('brainfuck');
    expect(unknown?.querySelector('span')).toBeNull();
    expect(unknown?.textContent).toBe('+[>+<-]');
    expect(bare?.hasAttribute('data-highlight')).toBe(false);
    expect(bare?.textContent).toBe('no language');
  });

  it('never interprets highlighted HTML code', async () => {
    const code = '<img src=x onerror=alert(1)><script>alert(2)</script>';
    const { container } = show(`\`\`\`html\n${code}\n\`\`\``);
    const block = container.querySelector('pre');
    await waitFor(() => expect(block?.getAttribute('data-highlight')).toBe('done'));
    expect(container.querySelector('img, script')).toBeNull();
    expect(block?.textContent).toBe(code);
  });

  it('shows mentions by current nickname, the reader’s own highlighted, with a fallback', () => {
    const { container } = show('<@2> <@1> <@9> <@5>', { mentions: [1, 2, 9] });
    const mentions = [...container.querySelectorAll('.mention')];
    expect(mentions.map((node) => node.textContent)).toEqual(['@Bruno', '@Ana', '@former member']);
    expect(mentions[1]?.classList.contains('mention--me')).toBe(true);
    expect(container.textContent).toContain('<@5>');
  });

  it('uses the Portuguese fallback for an unknown member', () => {
    const { container } = show('<@9>', { mentions: [9], locale: 'pt-BR' });
    expect(container.textContent).toBe('@ex-membro');
  });

  it('formats time tokens in the reader’s locale', () => {
    const unix = Date.UTC(2021, 3, 20, 16, 20, 30) / 1000;
    const { container } = show(`<t:${unix}:t> <t:${unix}:D> <t:${unix}>`);
    const times = [...container.querySelectorAll('time')];
    expect(times.map((node) => node.textContent)).toEqual([
      '4:20 PM',
      'April 20, 2021',
      'April 20, 2021 at 4:20 PM',
    ]);
    expect(times[0]?.getAttribute('dateTime')).toBe('2021-04-20T16:20:30.000Z');
    expect(times[0]?.getAttribute('title')).toBe('Tuesday, April 20, 2021 at 4:20 PM');
    const pt = show(`<t:${unix}:t> <t:${unix}:D>`, { locale: 'pt-BR' }).container;
    expect([...pt.querySelectorAll('time')].map((node) => node.textContent)).toEqual([
      '16:20',
      '20 de abril de 2021',
    ]);
  });

  it('formats relative time tokens from the clock', () => {
    const hourAgo = NOW / 1000 - 3600;
    const { container } = show(`<t:${hourAgo}:R> <t:${NOW / 1000 + 120}:R> <t:${NOW / 1000}:R>`);
    expect([...container.querySelectorAll('time')].map((node) => node.textContent)).toEqual([
      '1 hour ago',
      'in 2 minutes',
      'now',
    ]);
  });

  it('opens links through the formatting port, never navigating', () => {
    const { formatting } = show('see https://example.com/a_(b) now');
    const link = screen.getByRole('link', { name: 'https://example.com/a_(b)' });
    const click = fireEvent.click(link);
    expect(click).toBe(false);
    expect(formatting.openLink).toHaveBeenCalledWith('https://example.com/a_(b)');
    fireEvent(link, new MouseEvent('auxclick', { bubbles: true, cancelable: true, button: 1 }));
    expect(formatting.openLink).toHaveBeenCalledTimes(2);
  });

  it('shows the Punycode form of an internationalized host on hover', () => {
    show('https://exämple.com/x');
    const link = screen.getByRole('link', { name: 'https://exämple.com/x' });
    expect(link.getAttribute('title')).toBe('https://xn--exmple-cua.com/x');
  });

  it('leaves links with credentials as plain text', () => {
    const { container } = show('https://bank.example@evil.example/');
    expect(container.querySelector('a')).toBeNull();
    expect(container.textContent).toBe('https://bank.example@evil.example/');
  });

  it('hides a spoiler behind a button until it is activated', () => {
    const { container, formatting } = show('the end: ||Ana **wins** https://x.example||');
    const button = screen.getByRole('button', { name: 'Spoiler, hidden. Activate to reveal it.' });
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('link')).toBeNull();
    expect(container.querySelector('.spoiler__content')?.getAttribute('aria-hidden')).toBe('true');
    fireEvent.click(button);
    expect(screen.queryByRole('button')).toBeNull();
    const revealed = container.querySelector('.spoiler--revealed');
    expect(revealed?.textContent).toBe('Ana wins https://x.example');
    expect(document.activeElement).toBe(revealed);
    fireEvent.click(screen.getByRole('link', { name: 'https://x.example' }));
    expect(formatting.openLink).toHaveBeenCalledWith('https://x.example');
  });

  it('keeps everything inside a hidden spoiler inert: no nested button, no time tooltip', () => {
    const { container } = show('||outer <t:1618935630:t> ||inner|| end||');
    expect(container.querySelectorAll('button button')).toHaveLength(0);
    expect(container.querySelectorAll('button')).toHaveLength(1);
    expect(container.querySelector('time')?.hasAttribute('title')).toBe(false);
    fireEvent.click(screen.getByRole('button'));
    expect(container.querySelector('time')?.getAttribute('title')).toBe(
      'Tuesday, April 20, 2021 at 4:20 PM',
    );
    // The inner spoiler is its own button once the outer one is revealed.
    expect(screen.getByRole('button').getAttribute('aria-expanded')).toBe('false');
  });

  it('reveals a spoiler when its button is activated, and moves the focus onto the text', () => {
    show('||secret||', { locale: 'pt-BR' });
    const button = screen.getByRole('button', { name: 'Spoiler, oculto. Ative para revelar.' });
    // Hidden from assistive technology until then: the button's name is all there is.
    expect(screen.getByText('secret').closest('[aria-hidden="true"]')).not.toBeNull();
    button.focus();
    fireEvent.click(button);
    expect(screen.queryByRole('button')).toBeNull();
    const revealed = screen.getByText('secret');
    expect(revealed.closest('[aria-hidden="true"]')).toBeNull();
    expect(document.activeElement).toBe(revealed);
  });
});
