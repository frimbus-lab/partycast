// Feedback the administration views share: for data a settings tab loads, skeleton rows
// while loading, the reason and a retry when loading failed, and the data once it is there;
// and why the server refused a change.

import type { ReactNode } from 'react';

import { useI18n } from '../i18n/context';
import { failureMessage } from '../i18n/failures';
import { Skeleton } from '../ui/placeholders';
import type { Loaded } from './useAdminData';

export interface LoadingProps<T> {
  readonly loaded: Loaded<T>;
  retry(): void;
  children(value: T): ReactNode;
}

export function Loading<T>({ loaded, retry, children }: LoadingProps<T>) {
  const { t } = useI18n();
  if (loaded.state === 'loading') {
    return <Skeleton kind="row" label={t('admin.loading')} count={3} />;
  }
  if (loaded.state === 'failed') {
    return (
      <p className="note note--error" role="alert">
        {t('admin.loadFailed', { reason: failureMessage(t, loaded.failure) })}{' '}
        <button type="button" className="text-button" onClick={retry}>
          {t('admin.retry')}
        </button>
      </p>
    );
  }
  return children(loaded.value);
}

/** Why the server refused a change, announced when it appears. */
export function FailureNote({ text }: { text: string | undefined }) {
  return text ? (
    <p className="field-error" role="alert">
      {text}
    </p>
  ) : null;
}
