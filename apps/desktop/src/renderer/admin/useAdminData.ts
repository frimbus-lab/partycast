// What the settings tabs load over HTTP: the usable invitations and the bans, which have
// no realtime events, and the audit log, a page at a time (docs/spec/chat.md §4).

import type {
  AuditEntry,
  Ban,
  Invitation,
  RecoveryLinkInfo,
  ServerAccess,
} from '@partycast/protocol';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { RequestState } from '../app/useRequest';
import type { RestClient, RestResult } from '../connection/rest';
import type { Failure } from '../i18n/failures';
import { fetchServerAccess } from './access-api';
import { AUDIT_PAGE_SIZE, fetchAuditLog, listBans, listInvitations } from './api';
import { listRecoveryLinks } from './recovery-api';

export type Loaded<T> =
  | { readonly state: 'loading' }
  | { readonly state: 'failed'; readonly failure: Failure }
  | { readonly state: 'loaded'; readonly value: T };

function failed(result: Extract<RestResult<unknown>, { ok: false }>) {
  const { ok: _, ...failure } = result;
  return { state: 'failed', failure } as const;
}

/** A value loaded on mount and whenever `reload` is called. */
function useFetched<T>(rest: RestClient, fetch: (rest: RestClient) => Promise<RestResult<T>>) {
  const [list, setList] = useState<Loaded<T>>({ state: 'loading' });
  const reload = useCallback(() => {
    fetch(rest).then(
      (result) => setList(result.ok ? { state: 'loaded', value: result.value } : failed(result)),
      () => setList({ state: 'failed', failure: { reason: 'unexpected' } }),
    );
  }, [rest, fetch]);
  useEffect(reload, [reload]);
  return { list, reload };
}

/** A list loaded on mount and whenever `reload` is called. */
function useList<T>(rest: RestClient, fetch: (rest: RestClient) => Promise<RestResult<T[]>>) {
  return useFetched<T[]>(rest, fetch);
}

/** Whether the server has a password and the role it grants (joining.md §4). */
export function useServerAccess(rest: RestClient) {
  return useFetched<ServerAccess>(rest, fetchServerAccess);
}

/** The usable invitations, which have no realtime events. */
export function useInvitations(rest: RestClient) {
  return useList<Invitation>(rest, listInvitations);
}

/** The bans, newest first; they have no realtime events either. */
export function useBans(rest: RestClient) {
  return useList<Ban>(rest, listBans);
}

/** The recovery links that can still be used; they have no realtime events either. */
export function useRecoveryLinks(rest: RestClient) {
  return useList<RecoveryLinkInfo>(rest, listRecoveryLinks);
}

export interface AuditLog {
  readonly entries: readonly AuditEntry[];
  /** Whether older entries may exist: the last page was full. */
  readonly more: boolean;
  /** Loading the next page: whether it is in flight, and why it last failed. */
  readonly older: RequestState;
}

const IDLE: RequestState = { pending: false, failure: undefined };

/**
 * The audit log, newest first; `older` loads the page after the last entry shown. A page
 * that fails to load keeps the entries already shown, and only the newest request's
 * answer counts, so a late one cannot overwrite a newer.
 */
export function useAuditLog(rest: RestClient) {
  const [log, setLog] = useState<Loaded<AuditLog>>({ state: 'loading' });
  const latest = useRef(0);
  const load = useCallback(
    (shown: readonly AuditEntry[]) => {
      latest.current += 1;
      const request = latest.current;
      setLog((current) => loading(current, shown.length > 0));
      const settle = (result: RestResult<AuditEntry[]>) => {
        if (request === latest.current) {
          setLog((current) => settled(current, shown, result));
        }
      };
      fetchAuditLog(rest, shown.at(-1)?.id).then(settle, () =>
        settle({ ok: false, reason: 'unexpected' }),
      );
    },
    [rest],
  );
  useEffect(() => load([]), [load]);
  const entries = log.state === 'loaded' ? log.value.entries : [];
  return { log, older: () => load(entries), retry: () => load([]) };
}

/** The log while a page loads: the first one replaces everything, an older one adds. */
function loading(current: Loaded<AuditLog>, older: boolean): Loaded<AuditLog> {
  if (!older || current.state !== 'loaded') {
    return { state: 'loading' };
  }
  return { ...current, value: { ...current.value, older: { pending: true, failure: undefined } } };
}

/** The log once a page answered: added to what was `shown`, or the failure kept with it. */
function settled(
  current: Loaded<AuditLog>,
  shown: readonly AuditEntry[],
  result: RestResult<AuditEntry[]>,
): Loaded<AuditLog> {
  if (result.ok) {
    const more = result.value.length === AUDIT_PAGE_SIZE;
    return { state: 'loaded', value: { entries: [...shown, ...result.value], more, older: IDLE } };
  }
  if (shown.length === 0 || current.state !== 'loaded') {
    return failed(result);
  }
  const { ok: _, ...failure } = result;
  return { ...current, value: { ...current.value, older: { pending: false, failure } } };
}
