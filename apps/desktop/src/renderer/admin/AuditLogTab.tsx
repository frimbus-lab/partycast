// The audit log, read-only and newest first, a page at a time (chat.md §4).

import type { AuditEntry } from '@partycast/protocol';
import { ScrollText } from 'lucide-react';
import type { RequestState } from '../app/useRequest';
import { useI18n } from '../i18n/context';
import { failureMessage } from '../i18n/failures';
import type { ServerState } from '../store/server-state';
import { Button } from '../ui/buttons';
import { FieldError } from '../ui/fields';
import { EmptyState } from '../ui/placeholders';
import { describeEntry } from './audit-text';
import { Loading } from './Feedback';
import type { TabProps } from './server';
import { useAuditLog } from './useAdminData';
import { useDateTime } from './useDateTime';

export function AuditLogTab({ server }: TabProps) {
  const { t } = useI18n();
  const { log, older, retry } = useAuditLog(server.connection.rest);
  const dateTime = useDateTime();
  return (
    <Loading loaded={log} retry={retry}>
      {({ entries, more }) =>
        entries.length === 0 ? (
          <EmptyState icon={ScrollText} title={t('admin.audit.none')} />
        ) : (
          <>
            <ol className="admin-list" aria-label={t('admin.audit.entries')}>
              {entries.map((entry) => (
                <AuditRow key={entry.id} state={server.state} entry={entry} dateTime={dateTime} />
              ))}
            </ol>
            {more ? (
              <OlderButton
                state={log.state === 'loaded' ? log.value.older : undefined}
                load={older}
              />
            ) : (
              <p className="field-hint">{t('admin.audit.end')}</p>
            )}
          </>
        )
      }
    </Loading>
  );
}

interface RowProps {
  readonly state: ServerState;
  readonly entry: AuditEntry;
  dateTime(seconds: number): string;
}

function AuditRow({ state, entry, dateTime }: RowProps) {
  const { t } = useI18n();
  return (
    <li className="admin-list__item admin-list__row">
      <span className="admin-list__name">{describeEntry(t, state, entry)}</span>
      <time className="admin-list__meta" dateTime={new Date(entry.at * 1000).toISOString()}>
        {dateTime(entry.at)}
      </time>
    </li>
  );
}

/** Loads the next page; disabled while it loads, with the reason when it failed. */
function OlderButton({ state, load }: { state: RequestState | undefined; load(): void }) {
  const { t } = useI18n();
  const pending = state?.pending ?? false;
  const failure = state?.failure;
  return (
    <div className="audit-older">
      <Button small disabled={pending} onClick={load}>
        {t(pending ? 'admin.loading' : 'admin.audit.older')}
      </Button>
      <FieldError
        text={failure && t('admin.audit.olderFailed', { reason: failureMessage(t, failure) })}
      />
    </div>
  );
}
