// Joining with a nickname: checked locally first, then sent through the main process,
// which asks the user natively when the link was pasted. Each profile field left empty
// uses the default (ADR 0016); a field filled in is this server's own.

import { type FormEvent, type RefObject, useState } from 'react';
import { checkNickname, type NicknameCheck } from '../../shared/nickname';
import type { ServerFailure, ServerSession } from '../../shared/servers';
import { useServices } from '../app/services';
import { settle } from '../app/settle';
import { useI18n } from '../i18n/context';
import { failureMessage } from '../i18n/failures';
import type { Translate } from '../i18n/types';
import { type JoinChoices, usableNickname } from '../profile/custom';
import { useFocusLater } from '../ui/useFocusLater';

export interface JoinEvents {
  joined(session: ServerSession, choices: JoinChoices): void;
  /** The origin is pinned to another fingerprint: show the conflict instead. */
  conflict(): void;
}

export type Outcome =
  | { readonly kind: 'idle' }
  | { readonly kind: 'joining' }
  | { readonly kind: 'cancelled' }
  | { readonly kind: 'failed'; readonly failure: ServerFailure };

/** What the join form holds: what the person typed and chose, each possibly empty. */
export interface JoinInput {
  readonly nickname: string;
  /** The cropped picture chosen for this server; none uses the default. */
  readonly picture: Uint8Array | undefined;
  /** Keep a nickname typed without a default as the default too. */
  readonly makeDefault: boolean;
}

export function useJoin(link: string, on: JoinEvents, input: RefObject<HTMLInputElement | null>) {
  const { t } = useI18n();
  const { bridge, settings } = useServices();
  const [fieldError, setFieldError] = useState<string>();
  const [outcome, setOutcome] = useState<Outcome>({ kind: 'idle' });
  const focusLater = useFocusLater();

  const submit = async (event: FormEvent, form: JoinInput) => {
    event.preventDefault();
    const resolved = resolveNickname(form.nickname, usableNickname(settings.get().profile));
    setFieldError(resolved.ok ? undefined : resolved.message(t));
    if (!resolved.ok) {
      input.current?.focus();
      return;
    }
    setOutcome({ kind: 'joining' });
    const result = await settle(bridge.servers.join(link, resolved.nickname), 'join the server');
    if (result.ok) {
      on.joined(result.value, choicesFor(form, resolved));
    } else {
      const next = afterFailure(result, on);
      setOutcome(next.outcome);
      setFieldError(next.fieldError ? failureMessage(t, result) : undefined);
      if (next.fieldError) {
        // The field was disabled while joining, which took focus from it; it takes the
        // focus back once enabled, where its error is announced.
        focusLater(() => input.current);
      }
    }
  };
  return { fieldError, outcome, submit };
}

type Resolved =
  | { readonly ok: true; readonly nickname: string; readonly typed: boolean }
  | { readonly ok: false; message(t: Translate): string };

/** The nickname to join with: the one typed, or else the default; joining needs one. */
export function resolveNickname(typed: string, fallback: string): Resolved {
  if (typed.trim() === '' && fallback === '') {
    return { ok: false, message: (t) => t('join.nicknameNeeded') };
  }
  const own = typed.trim() !== '';
  const check = checkNickname(own ? typed : fallback);
  return check.ok
    ? { ok: true, nickname: check.nickname, typed: own }
    : { ok: false, message: (t) => nicknameMessage(t, check) };
}

/**
 * What the person chose: whether they typed the nickname, which is the server's own
 * unless it is the default, and the picture, which is.
 */
function choicesFor(form: JoinInput, resolved: Resolved & { ok: true }): JoinChoices {
  return {
    typedNickname: resolved.typed,
    makeDefault: form.makeDefault,
    ...(form.picture ? { picture: form.picture } : {}),
  };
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
    case 'nickname_taken':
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
