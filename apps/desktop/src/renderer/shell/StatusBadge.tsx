// The connection to the shown server, announced politely when it changes. It follows the
// same quiet rule as the banner (connection/notice.ts): a blip changes nothing here.
// Activating it opens the network panel.

import { useState } from 'react';

import type { DisplayStatus } from '../connection/notice';
import { useI18n } from '../i18n/context';
import type { Translate } from '../i18n/types';
import { NetworkPanel } from '../network/NetworkPanel';
import { useConnectionView } from '../network/useConnectionView';
import type { ServerConnection } from '../store/server-connection';
import { Tooltip } from '../ui/Tooltip';

function statusText(t: Translate, display: DisplayStatus): string {
  return display === 'offline' ? t('connection.offline') : t(`status.${display}`);
}

export function StatusBadge({ connection }: { connection: ServerConnection }) {
  const { t } = useI18n();
  const { display } = useConnectionView(connection);
  const [open, setOpen] = useState(false);
  const text = statusText(t, display);
  // The live region sits beside the button: Chromium leaves a live region out of the
  // button's name, which must start with the words it shows.
  return (
    <div className={`status status--${display}`}>
      <Tooltip content={t('connection.details')} side="bottom">
        <button
          type="button"
          className="status__line status__details"
          aria-haspopup="dialog"
          onClick={() => setOpen(true)}
        >
          <span className="status__light" aria-hidden="true" />
          {text} <span className="visually-hidden">{t('connection.details')}</span>
        </button>
      </Tooltip>
      <span className="visually-hidden" role="status">
        {text}
      </span>
      {open ? <NetworkPanel connection={connection} close={() => setOpen(false)} /> : null}
    </div>
  );
}
