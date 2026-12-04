// The words of the recovery phrase in the main window (ADR 0033): what this device knows
// of it, where it stands on each server, which actions apply, and what each came to.

import type { PhraseStatus, ServerPhraseState } from '../../shared/recovery-phrase';
import type { Translate } from '../i18n/types';
import type { ProgressView, Said } from './usePhrase';

/** Whether the person has a phrase, as far as this device can tell. */
export function hasPhrase(status: PhraseStatus): boolean {
  return (
    status.kept ||
    status.servers.some(
      ({ phrase }) =>
        phrase.state === 'inEffect' || (phrase.state === 'waiting' && phrase.action !== 'set'),
    )
  );
}

/** Whether any server can keep a phrase. */
export const canCommit = (status: PhraseStatus): boolean =>
  status.servers.some(({ phrase }) => phrase.state !== 'unsupported');

export function summaryText(t: Translate, status: PhraseStatus): string {
  if (status.kept) {
    return t('myPhrase.kept');
  }
  if (hasPhrase(status)) {
    return t('myPhrase.notKept');
  }
  return canCommit(status) ? t('myPhrase.none') : t('myPhrase.needServer');
}

/** A server's phrase in a few words; `dateTime` formats Unix seconds. */
export function stateText(
  t: Translate,
  phrase: ServerPhraseState,
  dateTime: (seconds: number) => string,
): string {
  if (phrase.state !== 'waiting') {
    return t(`myPhrase.state.${phrase.state}`);
  }
  const parts = [t(`myPhrase.waiting.${phrase.action}`, { date: dateTime(phrase.effectiveAt) })];
  if (phrase.fromThisDevice) {
    parts.push(t('myPhrase.fromThisDevice'));
  }
  if (phrase.approvable) {
    parts.push(t('myPhrase.approvable'));
  }
  return parts.join(', ');
}

/** What a finished action came to. */
export function saidText(t: Translate, { action, outcome }: Said): string {
  if (outcome === 'done') {
    return t(`myPhrase.done.${action}`);
  }
  return t(`myPhrase.${outcome}`);
}

/** What the secure window reported, line by line: that it is open, and each server's outcome. */
export function progressLines(t: Translate, view: ProgressView): string[] {
  const open = view.open ? [t('myPhrase.open')] : [];
  const { result } = view;
  if (result === null) {
    return open;
  }
  if (result.stage === 'committed') {
    const lines = result.servers.map((s) => `${s.name}: ${t(`myPhrase.commit.${s.outcome}`)}`);
    return [...open, t('myPhrase.committed'), ...lines];
  }
  const lines = result.servers.map(
    (s) => `${s.name}: ${t(`myPhrase.recoverOutcome.${s.outcome}`)}`,
  );
  return [...open, t('myPhrase.recovered'), ...lines];
}
