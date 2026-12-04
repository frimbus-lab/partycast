// The quiet suggestion to make a recovery phrase (ADR 0033, "When it is offered"): a
// dismissible banner, never a dialog, shown only when the main process names a reason
// and only once the person is on a server, so never before first use. "Not now" tells
// the main process, which does not suggest it again for that reason.

import { useState } from 'react';

import type { PhraseNudge } from '../../shared/recovery-phrase';
import { useServices } from '../app/services';
import { useI18n } from '../i18n/context';
import { usePhraseAction, usePhraseStatus } from './usePhrase';

export function PhraseBanner() {
  const { bridge } = useServices();
  const status = usePhraseStatus();
  const [dismissed, setDismissed] = useState<PhraseNudge | null>(null);
  const nudge = status?.nudge ?? null;
  if (nudge === null || nudge === dismissed || status?.servers.length === 0) {
    return null;
  }
  const notNow = () => {
    setDismissed(nudge);
    bridge.recoveryPhrase.dismissNudge(nudge).catch((error: unknown) => {
      console.error('Could not dismiss the suggestion', error);
    });
  };
  return <Banner nudge={nudge} notNow={notNow} />;
}

function Banner({ nudge, notNow }: { nudge: PhraseNudge; notNow(): void }) {
  const { t } = useI18n();
  const action = usePhraseAction();
  return (
    <section
      className="banner banner--dismissible banner--quiet"
      aria-label={t('myPhrase.heading')}
    >
      <p>{t(`myPhrase.nudge.${nudge}`)}</p>
      <button
        type="button"
        className="button button--small button--primary"
        disabled={action.running !== null}
        onClick={() => action.run('create')}
      >
        {t('myPhrase.create')}
      </button>
      <button type="button" className="text-button" onClick={notNow}>
        {t('myPhrase.notNow')}
      </button>
    </section>
  );
}
