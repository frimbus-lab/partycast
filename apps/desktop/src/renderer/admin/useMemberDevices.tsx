// A member's devices as a moderator sees them (chat.md §11), shared by the recovery link
// dialog and the member's device list: loading them, showing that they load or why they
// did not, and the day the server gives as 00:00 UTC in the reader's language.

import type { Device } from '@partycast/protocol';
import { type ReactNode, useCallback, useEffect, useMemo, useState } from 'react';

import type { RestClient } from '../connection/rest';
import { useI18n } from '../i18n/context';
import { failureMessage } from '../i18n/failures';
import { TextButton } from '../ui/buttons';
import { ErrorNote } from '../ui/fields';
import { listMemberDevices } from './recovery-api';
import type { Loaded } from './useAdminData';

/**
 * The member's devices, loaded on mount and again on `retry`, which shows them loading,
 * or on `refresh`, which keeps the list shown until the new one is in.
 */
export function useMemberDevices(rest: RestClient, member: number) {
  const [devices, setDevices] = useState<Loaded<Device[]>>({ state: 'loading' });
  const refresh = useCallback(() => {
    listMemberDevices(rest, member).then(
      (result) => {
        if (result.ok) {
          setDevices({ state: 'loaded', value: result.value });
        } else {
          const { ok: _, ...failure } = result;
          setDevices({ state: 'failed', failure });
        }
      },
      () => setDevices({ state: 'failed', failure: { reason: 'unexpected' } }),
    );
  }, [rest, member]);
  useEffect(refresh, [refresh]);
  const retry = () => {
    setDevices({ state: 'loading' });
    refresh();
  };
  return { devices, retry, refresh };
}

export interface DevicesLoadingProps {
  readonly devices: Loaded<Device[]>;
  readonly words: { readonly loading: string; failed(reason: string): string };
  retry(): void;
  children(devices: readonly Device[]): ReactNode;
}

/** That the devices load, why they did not with a retry, or `children` once they are in. */
export function DevicesLoading({ devices, words, retry, children }: DevicesLoadingProps) {
  const { t } = useI18n();
  if (devices.state === 'loading') {
    return (
      <p className="note" role="status">
        {words.loading}
      </p>
    );
  }
  if (devices.state === 'failed') {
    return (
      <ErrorNote>
        {words.failed(failureMessage(t, devices.failure))}{' '}
        <TextButton onClick={retry}>{t('admin.retry')}</TextButton>
      </ErrorNote>
    );
  }
  return children(devices.value);
}

/** A day the server gives as 00:00 UTC, as a date in the reader's language. */
export function useDayFormat(): (seconds: number) => string {
  const { locale } = useI18n();
  return useMemo(() => {
    const format = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' });
    return (seconds: number) => format.format(new Date(seconds * 1000));
  }, [locale]);
}
