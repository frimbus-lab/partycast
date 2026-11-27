// Joining with a nickname: checked locally first, then sent through the main process,
// which asks the user natively when the link was pasted.

import { type FormEvent, type RefObject, useState } from 'react';
import { checkNickname, type NicknameCheck } from '../../shared/nickname';
import type { ServerFailure, ServerSession } from '../../shared/servers';
import { useServices } from '../app/services';
import { settle } from '../app/settle';
import { useI18n } from '../i18n/context';
import { failureMessage } from '../i18n/failures';
import type { Translate } from '../i18n/types';

export interface JoinEvents {
  joined(session: ServerSession): void;
  /** The origin is pinned to another fingerprint: show the conflict instead. */
  conflict(): void;
}

export type Outcome =
  | { readonly kind: 'idle' }
  | { readonly kind: 'joining' }
  | { readonly kind: 'cancelled' }
  | { readonly kind: 'failed'; readonly failure: ServerFailure };

export function useJoin(link: string, on: JoinEvents, input: RefObject<HTMLInputElement | null>) {
  const { t } = useI18n();
  const { bridge } = useServices();
  const [fieldError, setFieldError] = useState<string>();
  const [outcome, setOutcome] = useState<Outcome>({ kind: 'idle' });

  const submit = async (event: FormEvent, nickname: string) => {
    event.preventDefault();
    const check = checkNickname(nickname);
    setFieldError(check.ok ? undefined : nicknameMessage(t, check));
    if (!check.ok) {
      input.current?.focus();
      return;
    }
    setOutcome({ kind: 'joining' });
    const result = await settle(bridge.servers.join(link, check.nickname), 'join the server');
    if (result.ok) {
      on.joined(result.value);
    } else {
      const next = afterFailure(result, on);
      setOutcome(next.outcome);
      setFieldError(next.fieldError ? failureMessage(t, result) : undefined);
    }
  };
  return { fieldError, outcome, submit };
}

/** What the form shows after a failed join; a pin conflict hands over to the conflict view. */
function afterFailure(
  failure: ServerFailure,
  on: JoinEvents,
): { outcome: Outcome; fieldError: boolean } {
  switch (failure.reason) {
    case 'pin_conflict':
      on.conflict();
      return { outcome: { kind: 'idle' }, fieldError: false };
    case 'invalid_nickname':
      return { outcome: { kind: 'idle' }, fieldError: true };
    case 'cancelled':
      return { outcome: { kind: 'cancelled' }, fieldError: false };
    default:
      return { outcome: { kind: 'failed', failure }, fieldError: false };
  }
}

export function nicknameMessage(
  t: Translate,
  check: Extract<NicknameCheck, { ok: false }>,
): string {
  switch (check.problem) {
    case 'tooLong':
      return t('nickname.tooLong', { length: check.length });
    case 'invisible':
      return t('nickname.invisible');
    case 'blank':
      return t('nickname.blank');
    default:
      return t('nickname.empty');
  }
}
