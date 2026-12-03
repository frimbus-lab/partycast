// Typing the twelve words in the secure window: to recover (with the address of one
// server and "Sign out my other devices", on by default), to check them, or to prove the
// current phrase when replacing it. A word with spaces in it spreads over the next fields,
// so the whole phrase can be typed in the first. Only the main process judges the words;
// a problem names at most which word is unknown.

import { type FormEvent, useId, useState } from 'react';

import {
  type EnterProblem,
  MAX_WORD_LENGTH,
  PHRASE_WORDS,
  type PhraseReply,
  type PhraseView,
} from '../../shared/phrase-window';
import { useI18n } from '../i18n/context';
import type { Translate } from '../i18n/types';
import { CancelButton } from './ReplyButton';
import { WordField } from './WordField';

type EnterView = Extract<PhraseView, { screen: 'enter' }>;

export function EnterScreen({
  view,
  reply,
}: {
  view: EnterView;
  reply: (answer: PhraseReply) => void;
}) {
  const { t } = useI18n();
  const [words, setWords] = useState<string[]>(() =>
    Array.from({ length: PHRASE_WORDS }, () => ''),
  );
  const [address, setAddress] = useState('');
  const [signOut, setSignOut] = useState(true);
  const recovering = view.purpose === 'recover';
  const submit = (event: FormEvent) => {
    event.preventDefault();
    reply(recovering ? { action: 'recover', words, address, signOut } : { action: 'words', words });
  };
  const unknown = view.problem?.kind === 'unknownWords' ? view.problem.words : [];
  return (
    <form className="phrase__screen" aria-labelledby="phrase-heading" onSubmit={submit}>
      <Heading purpose={view.purpose} />
      <div className="phrase__grid">
        {words.map((word, index) => (
          <WordField
            // biome-ignore lint/suspicious/noArrayIndexKey: the twelve fields never move
            key={index}
            label={t('phrase.words.word', { number: index + 1 })}
            value={word}
            invalid={unknown.includes(index)}
            onChange={(value) => setWords((all) => spread(all, index, value))}
          />
        ))}
      </div>
      {recovering ? <ServerFields {...{ address, setAddress, signOut, setSignOut }} /> : null}
      {view.problem ? (
        <p className="field-error" role="alert">
          {problemText(t, view.problem)}
        </p>
      ) : null}
      <Actions purpose={view.purpose} reply={reply} />
    </form>
  );
}

function Heading({ purpose }: { purpose: EnterView['purpose'] }) {
  const { t } = useI18n();
  return (
    <>
      <h1 id="phrase-heading">{t(`phrase.enter.${purpose}Heading`)}</h1>
      <p className="field-hint">{t(`phrase.enter.${purpose}Hint`)}</p>
    </>
  );
}

interface ServerFieldsProps {
  readonly address: string;
  readonly setAddress: (address: string) => void;
  readonly signOut: boolean;
  readonly setSignOut: (signOut: boolean) => void;
}

function ServerFields({ address, setAddress, signOut, setSignOut }: ServerFieldsProps) {
  const { t } = useI18n();
  return (
    <>
      <AddressField address={address} setAddress={setAddress} />
      <label className="phrase__check">
        <input
          type="checkbox"
          checked={signOut}
          onChange={(event) => setSignOut(event.target.checked)}
        />
        <span>
          {t('phrase.enter.signOut')}
          <span className="field-hint phrase__check-hint">{t('phrase.enter.signOutHint')}</span>
        </span>
      </label>
    </>
  );
}

function AddressField({ address, setAddress }: Pick<ServerFieldsProps, 'address' | 'setAddress'>) {
  const { t } = useI18n();
  const id = useId();
  return (
    <div className="phrase__field">
      <label className="field-label" htmlFor={`${id}-address`}>
        {t('phrase.enter.address')}
      </label>
      <input
        id={`${id}-address`}
        className="text-input"
        type="text"
        value={address}
        autoComplete="off"
        spellCheck={false}
        onChange={(event) => setAddress(event.target.value)}
      />
      <p className="field-hint">{t('phrase.enter.addressHint')}</p>
    </div>
  );
}

function Actions({
  purpose,
  reply,
}: {
  purpose: EnterView['purpose'];
  reply: (answer: PhraseReply) => void;
}) {
  const { t } = useI18n();
  const submit = { recover: 'recover', check: 'check', current: 'continue' } as const;
  return (
    <div className="button-row">
      <button type="submit" className="button button--primary">
        {t(`phrase.enter.${submit[purpose]}`)}
      </button>
      <CancelButton label={t('phrase.cancel')} reply={reply} />
    </div>
  );
}

/** `all` with `value` at `index`; words separated by spaces go on into the next fields. */
export function spread(all: readonly string[], index: number, value: string): string[] {
  const parts = value.split(/\s+/);
  const typed =
    value.trim() === ''
      ? [value]
      : parts.filter((part, i) => part !== '' || i === parts.length - 1);
  // Longer is no word of the list; the main process reads no more than this.
  const words = typed.map((word) => word.slice(0, MAX_WORD_LENGTH));
  return all.map((word, i) =>
    i >= index && i < index + words.length ? (words[i - index] ?? '') : word,
  );
}

export function problemText(t: Translate, problem: EnterProblem): string {
  switch (problem.kind) {
    case 'unknownWords':
      return problem.words
        .map((index) => t('phrase.enter.unknownWord', { number: index + 1 }))
        .join(' ');
    case 'badChecksum':
      return t('phrase.enter.badChecksum');
    case 'notCurrent':
      return t('phrase.enter.notCurrent');
    case 'address':
      return t('phrase.enter.badAddress');
    case 'server':
      return t(`phrase.enter.${problem.reason}`);
  }
}
