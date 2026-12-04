// Joining with a nickname: checked locally first, then sent through the main process,
// which asks the user natively when the link was pasted. A server reached by its address
// takes the server password or a request instead of an invitation (joining.md §4); the
// password is dropped from the form as it is sent. Each profile field left empty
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
import type { JoinWay } from './join-failure';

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
  /** The server password, for a server reached by address that takes one. */
  readonly password: string;
}

/** The form's fields that take the focus back with their error. */
export interface JoinFields {
  readonly nickname: RefObject<HTMLInputElement | null>;
  readonly password: RefObject<HTMLInputElement | null>;
}

export function useJoin(way: JoinWay, on: JoinEvents, fields: JoinFields) {
  const { t } = useI18n();
  const send = useSend(way);
  const check = useCheck(way, fields);
  const [outcome, setOutcome] = useState<Outcome>({ kind: 'idle' });
  const focusLater = useFocusLater();
  const submit = async (event: FormEvent, form: JoinInput, forgetPassword: () => void) => {
    event.preventDefault();
    const resolved = check.run(form);
    if (!resolved) {
      return;
    }
    setOutcome({ kind: 'joining' });
    const password = form.password;
    forgetPassword();
    const result = await send(resolved.nickname, password);
    if (result.ok) {
      on.joined(result.value, choicesFor(form, resolved));
      return;
    }
    const next = afterFailure(result, on);
    setOutcome(next.outcome);
    check.setFieldError(next.field === 'nickname' ? failureMessage(t, result) : undefined);
    // The field was disabled while joining, which took focus from it; it takes the focus
    // back once enabled, where its error is announced.
    const field = next.field && fields[next.field];
    return field && focusLater(() => field.current);
  };
  const { fieldError, passwordError } = check;
  return { fieldError, passwordError, outcome, submit };
}

/**
 * The checks before sending: a nickname, typed or the default, and the password where the
 * server takes no request instead. A failed check focuses its field and sends nothing.
 */
function useCheck(way: JoinWay, fields: JoinFields) {
  const { t } = useI18n();
  const { settings } = useServices();
  const [fieldError, setFieldError] = useState<string>();
  const [passwordError, setPasswordError] = useState<string>();
  const run = (form: JoinInput): (Resolved & { ok: true }) | undefined => {
    const resolved = resolveNickname(form.nickname, usableNickname(settings.get().profile));
    const missing = way.kind === 'address' && way.password && !way.request && form.password === '';
    setFieldError(resolved.ok ? undefined : resolved.message(t));
    setPasswordError(missing ? t('joinAddress.passwordNeeded') : undefined);
    if (!resolved.ok || missing) {
      (resolved.ok ? fields.password : fields.nickname).current?.focus();
      return undefined;
    }
    return resolved;
  };
  return { run, fieldError, passwordError, setFieldError };
}

/** Sends the join the way it gets in; an empty password asks to join as a request. */
function useSend(way: JoinWay) {
  const { bridge } = useServices();
  return (nickname: string, password: string) =>
    settle(
      way.kind === 'invitation'
        ? bridge.servers.join(way.link, nickname)
        : bridge.servers.joinByAddress(way.origin, nickname, password === '' ? null : password),
      'join the server',
    );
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

/** What the form shows after a failed join, and which field takes the focus back. */
function afterFailure(
  failure: ServerFailure,
  on: JoinEvents,
): { outcome: Outcome; field?: keyof JoinFields } {
  switch (failure.reason) {
    case 'pin_conflict':
      on.conflict();
      return { outcome: { kind: 'idle' } };
    case 'invalid_nickname':
    case 'nickname_taken':
      return { outcome: { kind: 'idle' }, field: 'nickname' };
    case 'password_incorrect':
      return { outcome: { kind: 'failed', failure }, field: 'password' };
    case 'cancelled':
      return { outcome: { kind: 'cancelled' } };
    default:
      return { outcome: { kind: 'failed', failure } };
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
