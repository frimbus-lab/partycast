// User Settings → Advanced → Identity → Recovery phrase (ADR 0033): what this device knows
// of the phrase, a change another device made that this one has not trusted yet, the
// phrase on each server, and the actions that apply now. Every action opens the secure
// window or a native question in the main process; the line under the buttons says what
// it came to, and while the secure window is open, what it reports.

import type { PendingPhraseChange, PhraseStatus } from '../../shared/recovery-phrase';
import { useDateTime } from '../admin/useDateTime';
import { useI18n } from '../i18n/context';
import {
  canCommit,
  hasPhrase,
  progressLines,
  saidText,
  stateText,
  summaryText,
} from './phrase-text';
import {
  type PhraseAction,
  usePhraseAction,
  usePhraseProgress,
  usePhraseStatus,
} from './usePhrase';

export function PhraseGroup() {
  const { t } = useI18n();
  const status = usePhraseStatus();
  const action = usePhraseAction();
  if (status === null) {
    return null;
  }
  return (
    <section
      className="phrase-group"
      aria-labelledby="settings-phrase"
      data-setting="recoveryPhrase"
    >
      <h3 id="settings-phrase" className="field-label">
        {t('myPhrase.heading')}
      </h3>
      <p className="field-hint">{t('myPhrase.what')}</p>
      {status.nudge ? <p className="note">{t(`myPhrase.nudge.${status.nudge}`)}</p> : null}
      <p>{summaryText(t, status)}</p>
      {status.pendingChange ? (
        <PendingChange change={status.pendingChange} action={action} />
      ) : null}
      <ServerStates status={status} />
      <PhraseButtons status={status} action={action} />
      <p className="note" role="status">
        {action.said ? saidText(t, action.said) : null}
      </p>
      <Progress />
    </section>
  );
}

type Action = ReturnType<typeof usePhraseAction>;

/** A change another device told of, trusted at `trustedAt` unless declined first. */
function PendingChange({ change, action }: { change: PendingPhraseChange; action: Action }) {
  const { t, formatDate } = useI18n();
  const dateTime = useDateTime();
  const device = change.device ?? t('myPhrase.anotherDevice');
  const words = { device, date: formatDate(change.arrivedAt) };
  return (
    <div className="note note--warning phrase-group__pending">
      <p>{t(change.removal ? 'myPhrase.pendingRemoved' : 'myPhrase.pendingReplaced', words)}</p>
      <p>{t('myPhrase.pendingTrust', { date: dateTime(change.trustedAt) })}</p>
      <div className="user-settings__actions">
        <ActionButton action={action} name="confirmChange" primary />
        <ActionButton action={action} name="declineChange" />
      </div>
    </div>
  );
}

function ServerStates({ status }: { status: PhraseStatus }) {
  const { t } = useI18n();
  const dateTime = useDateTime();
  if (status.servers.length === 0) {
    return null;
  }
  return (
    <dl
      className="user-settings__facts phrase-group__servers"
      aria-label={t('myPhrase.serversLabel')}
    >
      {status.servers.map((server) => (
        <div key={server.origin} className="phrase-group__server">
          <dt>{server.name}</dt>
          <dd>{stateText(t, server.phrase, dateTime)}</dd>
        </div>
      ))}
    </dl>
  );
}

/** The actions that apply to the phrase as it stands. */
function available(status: PhraseStatus): PhraseAction[] {
  const has = hasPhrase(status);
  const commit = canCommit(status);
  const waiting = status.servers.flatMap(({ phrase }) =>
    phrase.state === 'waiting' ? [phrase] : [],
  );
  const shown: [PhraseAction, boolean][] = [
    ['create', !has && commit],
    ['replace', has && commit],
    ['check', status.kept],
    ['recover', true],
    ['approve', waiting.some((phrase) => phrase.approvable)],
    ['cancelPending', waiting.length > 0],
    ['remove', has && commit],
  ];
  return shown.filter(([, show]) => show).map(([name]) => name);
}

function PhraseButtons({ status, action }: { status: PhraseStatus; action: Action }) {
  return (
    <div className="user-settings__actions">
      {available(status).map((name) => (
        <ActionButton key={name} action={action} name={name} primary={name === 'create'} />
      ))}
    </div>
  );
}

interface ActionButtonProps {
  readonly action: Action;
  readonly name: PhraseAction;
  readonly primary?: boolean;
}

function ActionButton({ action, name, primary = false }: ActionButtonProps) {
  const { t } = useI18n();
  const look = primary ? 'button--primary' : name === 'remove' ? 'button--danger' : '';
  return (
    <button
      type="button"
      className={`button button--small ${look}`.trim()}
      disabled={action.running !== null}
      onClick={() => action.run(name)}
    >
      {t(`myPhrase.${name}`)}
    </button>
  );
}

/** What the secure window reports while it is open, and the results it left. */
export function Progress() {
  const { t } = useI18n();
  const lines = progressLines(t, usePhraseProgress());
  if (lines.length === 0) {
    return null;
  }
  const [first, ...servers] = lines;
  return (
    <div className="phrase-group__progress" role="status">
      <p className="field-hint">{first}</p>
      {servers.length > 0 ? (
        <ul className="phrase-group__results">
          {servers.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
