// The secure window's screens, one per view the main process sends; each reply goes back
// to it. A view that replaces another unmounts it, and what it held goes with it.

import { useEffect, useState } from 'react';

import type { PhraseReply, PhraseView, PhraseWindowApi } from '../../shared/phrase-window';
import { useI18n } from '../i18n/context';
import { EnterScreen } from './EnterScreen';
import { ConfirmScreen, IntroScreen, WordsScreen } from './NewPhraseScreens';
import { CheckedScreen, DoneScreen, Notice, OfferScreen, RecoveredScreen } from './ResultScreens';

export interface PhraseWindowProps {
  readonly api: Pick<PhraseWindowApi, 'onView' | 'reply'>;
}

export function PhraseWindow({ api }: PhraseWindowProps) {
  const [view, setView] = useState<PhraseView | null>(null);
  useEffect(() => api.onView(setView), [api]);
  const reply = (answer: PhraseReply) => {
    api.reply(answer).catch((error: unknown) => console.error('Could not answer', error));
  };
  return <main className="phrase">{view ? <Screen view={view} reply={reply} /> : null}</main>;
}

function Screen({ view, reply }: { view: PhraseView; reply: (answer: PhraseReply) => void }) {
  const { t } = useI18n();
  switch (view.screen) {
    case 'intro':
      return <IntroScreen replacing={view.replacing} reply={reply} />;
    case 'words':
      return <WordsScreen words={view.words} reply={reply} />;
    case 'confirm':
      return <ConfirmScreen key={view.positions.join()} view={view} reply={reply} />;
    case 'enter':
      return <EnterScreen key={view.purpose} view={view} reply={reply} />;
    case 'working':
      return <Notice text={t('phrase.working')} busy />;
    case 'recovered':
      return <RecoveredScreen view={view} reply={reply} />;
    case 'offerNew':
      return <OfferScreen reply={reply} />;
    case 'checked':
      return <CheckedScreen result={view.result} reply={reply} />;
    case 'done':
      return <DoneScreen view={view} reply={reply} />;
    case 'abandoned':
      return <Notice text={t('phrase.abandoned')} reply={reply} />;
  }
}
