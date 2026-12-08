// The secure window's page: each view the main process sends, and each reply, in both
// languages; words that cannot be copied; twelve fields a pasted phrase spreads over.

import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import type { PhraseReply, PhraseView } from '../../shared/phrase-window';
import { I18nContext } from '../i18n/context';
import { createTranslator } from '../i18n/translate';
import { spread } from './EnterScreen';
import { PhraseWindow } from './PhraseWindow';

const WORDS = 'letter army path animal flash duck captain course merit good glove bus'.split(' ');

function show(first: PhraseView, locale: 'en' | 'pt-BR' = 'en') {
  let push: (view: PhraseView) => void = () => undefined;
  const replies: PhraseReply[] = [];
  const api = {
    onView: (listener: (view: PhraseView) => void) => {
      push = listener;
      listener(first);
      return () => undefined;
    },
    reply: vi.fn((reply: PhraseReply) => {
      replies.push(reply);
      return Promise.resolve();
    }),
  };
  render(
    <I18nContext value={createTranslator(locale)}>
      <PhraseWindow api={api} />
    </I18nContext>,
  );
  return { replies, next: (view: PhraseView) => act(() => push(view)) };
}

describe('the secure window', () => {
  it('explains the phrase, that it is no wallet and cannot be shown again', () => {
    const { replies } = show({ screen: 'intro', replacing: true });
    expect(screen.getByText(/not a cryptocurrency wallet/)).toBeTruthy();
    expect(screen.getByText(/never keeps them/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'I have my current phrase' }));
    fireEvent.click(screen.getByRole('button', { name: 'Show my words' }));
    expect(replies).toEqual([{ action: 'current' }, { action: 'continue' }]);
  });

  it('shows the twelve words in order, with no way to copy them', () => {
    const { replies } = show({ screen: 'words', words: WORDS });
    const items = screen.getAllByRole('listitem').map((item) => item.textContent);
    expect(items).toEqual(WORDS.map((word, index) => `${index + 1}${word}`));
    expect(screen.queryByRole('button', { name: /copy/i })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'I wrote them down' }));
    expect(replies).toEqual([{ action: 'continue' }]);
  });

  it('asks for the words at the chosen places, and says when one is wrong', () => {
    const { replies, next } = show({ screen: 'confirm', positions: [0, 4, 11], wrong: false });
    fireEvent.change(screen.getByLabelText('Word 1'), { target: { value: 'lett' } });
    fireEvent.change(screen.getByLabelText('Word 5'), { target: { value: 'flash' } });
    fireEvent.change(screen.getByLabelText('Word 12'), { target: { value: 'bus' } });
    fireEvent.click(screen.getByRole('button', { name: 'Check' }));
    expect(replies).toEqual([{ action: 'words', words: ['lett', 'flash', 'bus'] }]);
    next({ screen: 'confirm', positions: [0, 4, 11], wrong: true });
    expect(screen.getByRole('alert').textContent).toContain('not what you were shown');
  });

  it('recovers with twelve words, an address and other devices signed out by default', () => {
    const { replies, next } = show({ screen: 'enter', purpose: 'recover', problem: null });
    fireEvent.change(screen.getByLabelText('Word 1'), { target: { value: WORDS.join(' ') } });
    fireEvent.change(screen.getByLabelText(/Address or invitation link/), {
      target: { value: 'amigos.example.com' },
    });
    expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Recover' }));
    expect(replies).toEqual([
      { action: 'recover', words: WORDS, address: 'amigos.example.com', signOut: true },
    ]);
    next({ screen: 'enter', purpose: 'recover', problem: { kind: 'unknownWords', words: [2] } });
    expect(screen.getByRole('alert').textContent).toBe('Word 3 is not one of the phrase words.');
    expect(screen.getByLabelText('Word 3').getAttribute('aria-invalid')).toBe('true');
    expect((screen.getByLabelText('Word 3') as HTMLInputElement).value).toBe('path');
  });

  it('types each server’s outcome, in Brazilian Portuguese too', () => {
    show(
      {
        screen: 'recovered',
        servers: [
          { name: 'Os Amigos', outcome: 'recovered' },
          { name: 'Jogos', outcome: 'unreachable' },
        ],
        retry: true,
      },
      'pt-BR',
    );
    expect(screen.getByText('Recuperado')).toBeTruthy();
    expect(screen.getByText('Não responde agora.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Tentar de novo' })).toBeTruthy();
  });

  it('answers a check plainly', () => {
    show({ screen: 'checked', result: 'doesNotMatch' });
    expect(screen.getByRole('status').textContent).toBe(
      'These words are not your recovery phrase. Nothing was changed.',
    );
  });
});

describe('what a flow came to', () => {
  it('lists each server of a new phrase, and says when it replaced the old one', () => {
    const { replies } = show({
      screen: 'done',
      servers: [
        { name: 'Os Amigos', outcome: 'set' },
        { name: 'Jogos', outcome: 'waits' },
        { name: 'Velho', outcome: 'unsupported' },
      ],
      replaced: true,
    });
    expect(screen.getByText(/old phrase stopped working/)).toBeTruthy();
    expect(screen.getByText('In effect')).toBeTruthy();
    expect(screen.getByText(/Starts in seven days/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(replies).toEqual([{ action: 'continue' }]);
  });

  it('says a phrase made before any server waits for one', () => {
    show({ screen: 'done', servers: [], replaced: false });
    expect(screen.getByText(/not joined a server yet/)).toBeTruthy();
  });

  it('offers a new phrase after recovering, or not now', () => {
    const { replies } = show({ screen: 'offerNew' });
    expect(screen.getByText(/revealed your phrase’s key/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
    fireEvent.click(screen.getByRole('button', { name: 'Make a new phrase' }));
    expect(replies).toEqual([{ action: 'later' }, { action: 'continue' }]);
  });

  it('shows working, and that nothing was registered when the person declined', () => {
    const { replies, next } = show({ screen: 'working' });
    expect(screen.getByRole('status').getAttribute('aria-busy')).toBe('true');
    next({ screen: 'abandoned' });
    expect(screen.getByRole('status').textContent).toContain('Nothing was registered');
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(replies).toEqual([{ action: 'continue' }]);
  });

  it('checks and replaces with the words typed, each with its own heading', () => {
    const { replies, next } = show({
      screen: 'enter',
      purpose: 'check',
      problem: { kind: 'badChecksum' },
    });
    expect(screen.getByRole('heading', { name: 'Check your phrase' })).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toContain('One of the words is wrong');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    next({ screen: 'enter', purpose: 'current', problem: { kind: 'notCurrent' } });
    expect(screen.getByRole('alert').textContent).toContain('not your current phrase');
    next({ screen: 'enter', purpose: 'recover', problem: { kind: 'address' } });
    expect(screen.getByRole('alert').textContent).toContain('That address cannot be reached');
    const declined = { kind: 'server', reason: 'declined' } as const;
    next({ screen: 'enter', purpose: 'recover', problem: declined });
    expect(screen.getByRole('alert').textContent).toBe(
      'You did not connect to that server. Nothing was sent.',
    );
    expect(replies).toEqual([{ action: 'cancel' }]);
  });
});

describe('the plainer variants of a screen', () => {
  it('offers no current phrase when there is none to replace', () => {
    const { replies } = show({ screen: 'intro', replacing: false });
    expect(screen.queryByText(/You already have a phrase/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'I have my current phrase' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(replies).toEqual([{ action: 'cancel' }]);
  });

  it('replies the words alone for the current phrase, a cleared field left empty', () => {
    const { replies } = show({ screen: 'enter', purpose: 'current', problem: null });
    expect(screen.queryByLabelText(/Address or invitation link/)).toBeNull();
    fireEvent.change(screen.getByLabelText('Word 1'), { target: { value: WORDS.join(' ') } });
    fireEvent.change(screen.getByLabelText('Word 12'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(replies).toEqual([{ action: 'words', words: [...WORDS.slice(0, 11), ''] }]);
  });

  it('offers no second try when every server answered', () => {
    const { replies } = show({
      screen: 'recovered',
      servers: [{ name: 'Os Amigos', outcome: 'recovered' }],
      retry: false,
    });
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(replies).toEqual([{ action: 'continue' }]);
  });
});

describe('spread', () => {
  it('fills the next fields from a field with spaces in it, and keeps a word being typed', () => {
    const empty = Array(12).fill('');
    expect(spread(empty, 10, 'glove bus extra')).toEqual([...Array(10).fill(''), 'glove', 'bus']);
    expect(spread(empty, 0, 'lett')).toEqual(['lett', ...Array(11).fill('')]);
    expect(spread(empty, 0, 'letter ')).toEqual(['letter', '', ...Array(10).fill('')]);
    expect(
      spread(empty, 0, `${'x'.repeat(40)} bus`)
        .map((w) => w.length)
        .slice(0, 2),
    ).toEqual([32, 3]);
  });
});
