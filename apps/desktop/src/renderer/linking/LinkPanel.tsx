// "Link a device" in User Settings → Devices (ADR 0030): opens a slot on one of this
// device's servers, shows its link as a QR code and its short code for the new device,
// then follows the pairing (comparing the six digits in each device's native dialog,
// sharing, signing in to each server) to its end, with Cancel until then.

import { useState } from 'react';

import type { LinkingInvite, LinkingState } from '../../shared/device-linking';
import { useDateTime } from '../admin/useDateTime';
import { useServices } from '../app/services';
import { useI18n } from '../i18n/context';
import { LinkProgress } from './LinkProgress';
import { isOver } from './linking-text';
import { QrCode } from './QrCode';
import { useLinkingState } from './useLinkingState';

type StartProblem = 'noRelay' | 'busy' | 'failed';

export function LinkPanel() {
  const { t } = useI18n();
  const state = useLinkingState();
  const host = useHostStart();
  // A pairing this panel started, or one still running as host; never a guest's.
  const shown = state?.role === 'host' && (host.invite !== null || !isOver(state)) ? state : null;
  return (
    <section
      className="user-settings__group link-panel"
      aria-labelledby="link-device"
      data-setting="linkDevice"
    >
      <h2 id="link-device" className="user-settings__subheading">
        {t('linking.heading')}
      </h2>
      {shown ? <Pairing state={shown} host={host} /> : <Start host={host} />}
    </section>
  );
}

type Host = ReturnType<typeof useHostStart>;

function useHostStart() {
  const { bridge } = useServices();
  const [invite, setInvite] = useState<LinkingInvite | null>(null);
  const [problem, setProblem] = useState<StartProblem>();
  const [starting, setStarting] = useState(false);
  const start = () => {
    setStarting(true);
    setProblem(undefined);
    setInvite(null);
    bridge.linking
      .start()
      .then(
        (result) =>
          result.outcome === 'started' ? setInvite(result.invite) : setProblem(result.outcome),
        (error: unknown) => {
          console.error('Could not start linking', error);
          setProblem('failed');
        },
      )
      .finally(() => setStarting(false));
  };
  const cancel = () => {
    bridge.linking.cancel().catch((error: unknown) => console.error('Could not cancel', error));
  };
  return { invite, problem, starting, start, cancel };
}

function Start({ host }: { host: Host }) {
  const { t } = useI18n();
  return (
    <>
      <p className="field-hint">{t('linking.hint')}</p>
      <button type="button" className="button" disabled={host.starting} onClick={host.start}>
        {host.starting ? t('linking.starting') : t('linking.start')}
      </button>
      {host.problem ? (
        <p className="note note--error" role="alert">
          {t(`linking.${host.problem}`)}
          {host.problem === 'busy' ? (
            <>
              {' '}
              <button type="button" className="text-button" onClick={host.cancel}>
                {t('linking.cancel')}
              </button>
            </>
          ) : null}
        </p>
      ) : null}
    </>
  );
}

function Pairing({ state, host }: { state: LinkingState; host: Host }) {
  const { t } = useI18n();
  return (
    <>
      <p className="field-hint">{t('linking.via', { server: state.relay.name })}</p>
      {state.phase === 'waiting' && host.invite ? <Invite invite={host.invite} /> : null}
      <LinkProgress state={state} />
      <div className="user-settings__actions">
        {isOver(state) ? (
          <button type="button" className="button" onClick={host.start}>
            {t('linking.again')}
          </button>
        ) : (
          <button type="button" className="button button--quiet" onClick={host.cancel}>
            {t('linking.cancel')}
          </button>
        )}
      </div>
    </>
  );
}

/** The slot's link as a QR code and its short code, and until when they work. */
function Invite({ invite }: { invite: LinkingInvite }) {
  const { t } = useI18n();
  const time = useDateTime();
  return (
    <>
      <p>{t('linking.instructions')}</p>
      <div className="link-invite">
        <QrCode text={invite.link} label={t('linking.qr')} />
        <dl className="link-invite__code">
          <dt>{t('linking.code')}</dt>
          <dd className="code">{invite.code}</dd>
        </dl>
      </div>
      <p className="field-hint link-invite__expires">
        {t('linking.expires', { time: time(invite.expiresAt) })}
      </p>
    </>
  );
}
