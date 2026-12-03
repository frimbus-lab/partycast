// What a phrase flow came to, in the secure window: each server's recovery, the offer of a
// new phrase, a check's answer, a new phrase registered, and plain notices.

import type { PhraseView } from '../../shared/phrase-window';
import { useI18n } from '../i18n/context';
import { type Reply, ReplyButton } from './ReplyButton';

function ContinueButton({ label, reply }: { label: string; reply: Reply }) {
  return <ReplyButton label={label} answer={{ action: 'continue' }} reply={reply} kind="primary" />;
}

export function Notice({ text, busy, reply }: { text: string; busy?: boolean; reply?: Reply }) {
  const { t } = useI18n();
  return (
    <section className="phrase__screen">
      <p role="status" aria-busy={busy || undefined}>
        {text}
      </p>
      {reply ? <ContinueButton label={t('phrase.close')} reply={reply} /> : null}
    </section>
  );
}

type RecoveredView = Extract<PhraseView, { screen: 'recovered' }>;

export function RecoveredScreen({ view, reply }: { view: RecoveredView; reply: Reply }) {
  const { t } = useI18n();
  return (
    <section className="phrase__screen" aria-labelledby="phrase-heading">
      <h1 id="phrase-heading">{t('phrase.recovered.heading')}</h1>
      <ul className="phrase__outcomes">
        {view.servers.map(({ name, outcome }) => (
          <li key={name} data-outcome={outcome}>
            <span className="phrase__server">{name}</span>
            <span>{t(`phrase.recovered.${outcome}`)}</span>
          </li>
        ))}
      </ul>
      <div className="button-row">
        <ContinueButton label={t('phrase.recovered.continue')} reply={reply} />
        {view.retry ? (
          <ReplyButton
            label={t('phrase.recovered.retry')}
            answer={{ action: 'retry' }}
            reply={reply}
          />
        ) : null}
      </div>
    </section>
  );
}

export function OfferScreen({ reply }: { reply: Reply }) {
  const { t } = useI18n();
  return (
    <section className="phrase__screen" aria-labelledby="phrase-heading">
      <h1 id="phrase-heading">{t('phrase.offer.heading')}</h1>
      <p>{t('phrase.offer.why')}</p>
      <p>{t('phrase.offer.fix')}</p>
      <div className="button-row">
        <ContinueButton label={t('phrase.offer.make')} reply={reply} />
        <ReplyButton
          label={t('phrase.offer.later')}
          answer={{ action: 'later' }}
          reply={reply}
          kind="quiet"
        />
      </div>
    </section>
  );
}

type CheckedView = Extract<PhraseView, { screen: 'checked' }>;

export function CheckedScreen({ result, reply }: { result: CheckedView['result']; reply: Reply }) {
  const { t } = useI18n();
  return (
    <section className="phrase__screen">
      <p role="status" data-result={result}>
        {t(`phrase.checked.${result}`)}
      </p>
      <ContinueButton label={t('phrase.close')} reply={reply} />
    </section>
  );
}

type DoneView = Extract<PhraseView, { screen: 'done' }>;

export function DoneScreen({ view, reply }: { view: DoneView; reply: Reply }) {
  const { t } = useI18n();
  return (
    <section className="phrase__screen" aria-labelledby="phrase-heading">
      <h1 id="phrase-heading">{t('phrase.done.heading')}</h1>
      {view.replaced ? <p>{t('phrase.done.replaced')}</p> : null}
      {view.servers.length === 0 ? <p>{t('phrase.done.none')}</p> : null}
      <ul className="phrase__outcomes">
        {view.servers.map(({ name, outcome }) => (
          <li key={name} data-outcome={outcome}>
            <span className="phrase__server">{name}</span>
            <span>{t(`phrase.done.${outcome}`)}</span>
          </li>
        ))}
      </ul>
      <ContinueButton label={t('phrase.done.finish')} reply={reply} />
    </section>
  );
}
