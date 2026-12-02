// The connection to the shown server, announced politely when it changes. It follows the
// same quiet rule as the banner (connection/notice.ts): a blip changes nothing here.
// At rest it takes no line: a small button in the sidebar's header, whose light shows the
// health and which opens the network panel. While the connection is not well (connecting,
// reconnecting, offline or failed) a line under the header says so in words as well.

import { Activity } from 'lucide-react';
import { useState } from 'react';

import type { DisplayStatus } from '../connection/notice';
import { useI18n } from '../i18n/context';
import type { Translate } from '../i18n/types';
import { NetworkPanel } from '../network/NetworkPanel';
import { useConnectionView } from '../network/useConnectionView';
import type { ServerConnection } from '../store/server-connection';
import { Icon } from '../ui/Icon';
import { Tooltip } from '../ui/Tooltip';

function statusText(t: Translate, display: DisplayStatus): string {
  return display === 'offline' ? t('connection.offline') : t(`status.${display}`);
}

export interface ConnectionStatus {
  readonly display: DisplayStatus;
  readonly text: string;
  open(): void;
}

/** The connection's health in words, and the network panel it opens. */
export function useConnectionStatus(connection: ServerConnection) {
  const { t } = useI18n();
  const { display } = useConnectionView(connection);
  const [open, setOpen] = useState(false);
  const status: ConnectionStatus = {
    display,
    text: statusText(t, display),
    open: () => setOpen(true),
  };
  const panel = open ? <NetworkPanel connection={connection} close={() => setOpen(false)} /> : null;
  return { status, panel };
}

/** The button in the header: a light for the health, and the details on activation. */
export function StatusButton({ status }: { status: ConnectionStatus }) {
  const { t } = useI18n();
  const details = t('connection.details');
  // The live region sits beside the button: Chromium leaves a live region out of the
  // button's name, which starts with the status it shows.
  return (
    <span className={`status status--${status.display}`}>
      <Tooltip content={`${status.text} · ${details}`} side="bottom">
        <button
          type="button"
          className="icon-button icon-button--small status__details"
          aria-haspopup="dialog"
          onClick={status.open}
        >
          <Icon icon={Activity} />
          <span className="status__light" aria-hidden="true" />
          <span className="visually-hidden">
            {status.text} {details}
          </span>
        </button>
      </Tooltip>
      <span className="visually-hidden" role="status">
        {status.text}
      </span>
    </span>
  );
}

/**
 * The health in words under the header, only while the connection is not well. The
 * status region above has announced it already, so this line is for the eyes alone.
 */
export function StatusLine({ status }: { status: ConnectionStatus }) {
  if (status.display === 'connected') {
    return null;
  }
  return (
    <p className={`status-line status--${status.display}`} aria-hidden="true">
      <span className="status__light" />
      <span className="status-line__text">{status.text}</span>
    </p>
  );
}
