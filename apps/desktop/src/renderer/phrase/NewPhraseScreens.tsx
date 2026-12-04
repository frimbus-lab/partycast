// Making a phrase in the secure window: what it is, the twelve words to write down, and
// three of them typed back. The words are shown as text that cannot be selected; nothing
// offers to copy them.

import { type FormEvent, useState } from 'react';

import { MAX_WORD_LENGTH, type PhraseView } from '../../shared/phrase-window';
import { useI18n } from '../i18n/context';
import { CancelButton, type Reply, ReplyButton } from './ReplyButton';
import { WordField } from './WordField';

const CONTINUE = { action: 'continue' } as const;

export function IntroScreen({ replacing, reply }: { replacing: boolean; reply: Reply }) {
  const { t } = useI18n();
  return (
    <section className="phrase__screen" aria-labelledby="phrase-heading">
      <h1 id="phrase-heading">{t('phrase.intro.heading')}</h1>
      <p>{t('phrase.intro.what')}</p>
      <p>{t('phrase.intro.paper')}</p>
      <p>{t('phrase.intro.once')}</p>
      <p className="phrase__warning">{t('phrase.intro.wallet')}</p>
      {replacing ? <p>{t('phrase.intro.replacing')}</p> : null}
      <div className="button-row">
        <ReplyButton
          label={t('phrase.intro.show')}
          answer={CONTINUE}
          reply={reply}
          kind="primary"
        />
        {replacing ? (
          <ReplyButton
            label={t('phrase.intro.current')}
            answer={{ action: 'current' }}
            reply={reply}
          />
        ) : null}
        <CancelButton label={t('phrase.cancel')} reply={reply} />
      </div>
    </section>
  );
}

export function WordsScreen({ words, reply }: { words: readonly string[]; reply: Reply }) {
  const { t } = useI18n();
  return (
    <section className="phrase__screen" aria-labelledby="phrase-heading">
      <h1 id="phrase-heading">{t('phrase.words.heading')}</h1>
      <p className="field-hint">{t('phrase.words.hint')}</p>
      <ol className="phrase__words" aria-label={t('phrase.title')}>
        {words.map((word, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: a word's place is what it is; words may repeat
          <li key={index} className="phrase__word">
            <span className="phrase__number" aria-hidden="true">
              {index + 1}
            </span>
            <span className="phrase__text">{word}</span>
          </li>
        ))}
      </ol>
      <div className="button-row">
        <ReplyButton
          label={t('phrase.words.written')}
          answer={CONTINUE}
          reply={reply}
          kind="primary"
        />
        <CancelButton label={t('phrase.cancel')} reply={reply} />
      </div>
    </section>
  );
}

type ConfirmView = Extract<PhraseView, { screen: 'confirm' }>;

export function ConfirmScreen({ view, reply }: { view: ConfirmView; reply: Reply }) {
  const { t } = useI18n();
  const [typed, setTyped] = useState<string[]>(() => view.positions.map(() => ''));
  const type = (index: number, value: string) =>
    setTyped((all) => all.map((word, i) => (i === index ? value.slice(0, MAX_WORD_LENGTH) : word)));
  const submit = (event: FormEvent) => {
    event.preventDefault();
    reply({ action: 'words', words: typed });
  };
  return (
    <form className="phrase__screen" aria-labelledby="phrase-heading" onSubmit={submit}>
      <h1 id="phrase-heading">{t('phrase.confirm.heading')}</h1>
      <p className="field-hint">{t('phrase.confirm.hint')}</p>
      {view.positions.map((position, index) => (
        <WordField
          key={position}
          label={t('phrase.words.word', { number: position + 1 })}
          value={typed[index] ?? ''}
          invalid={view.wrong}
          onChange={(value) => type(index, value)}
        />
      ))}
      {view.wrong ? <Wrong text={t('phrase.confirm.wrong')} /> : null}
      <ConfirmActions reply={reply} />
    </form>
  );
}

function ConfirmActions({ reply }: { reply: Reply }) {
  const { t } = useI18n();
  return (
    <div className="button-row">
      <button type="submit" className="button button--primary">
        {t('phrase.confirm.submit')}
      </button>
      <ReplyButton label={t('phrase.confirm.again')} answer={{ action: 'back' }} reply={reply} />
      <CancelButton label={t('phrase.cancel')} reply={reply} />
    </div>
  );
}

function Wrong({ text }: { text: string }) {
  return (
    <p className="field-error" role="alert">
      {text}
    </p>
  );
}
