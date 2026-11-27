// The network panel, opened from the connection status: the state and how long it has
// lasted, round trips (now, average, jitter and the last minute), reconnections, and
// what the server is. It is built from sections, so voice statistics from LiveKit can
// join as one more without touching the rest. While it is open the connection pings
// every two seconds; otherwise every fifteen.

import './network.css';

import { useEffect, useState, useSyncExternalStore } from 'react';

import { CLIENT_PROTOCOL, type Result, type ServerProbe } from '../../shared/servers';
import { useServices } from '../app/services';
import { type LinkSnapshot, recent, summarize } from '../connection/link-stats';
import { useI18n } from '../i18n/context';
import type { Translate } from '../i18n/types';
import type { ServerConnection } from '../store/server-connection';
import { Dialog } from '../ui/Dialog';
import { Sparkline } from './Sparkline';
import { useNow } from './useConnectionView';

interface NetworkPanelProps {
  readonly connection: ServerConnection;
  readonly close: () => void;
}

export function NetworkPanel({ connection, close }: NetworkPanelProps) {
  const { t } = useI18n();
  const { stats, server } = connection;
  const snapshot = useSyncExternalStore(stats.subscribe, stats.getSnapshot);
  const now = useNow(true);
  const probe = useServerProbe(server.origin);
  useWatching(connection);
  const title = t('connection.panel.title', { name: server.name });
  return (
    <Dialog options={{ label: title, close, className: 'network-panel' }}>
      <h2 className="dialog__title">{title}</h2>
      <p className="network-panel__state">{stateLine(t, snapshot, now)}</p>
      <LatencySection snapshot={snapshot} now={now} />
      <PanelSection
        title={t('connection.panel.link')}
        rows={linkRows(t, snapshot, server.origin)}
      />
      <PanelSection title={t('connection.panel.server')} rows={serverRows(t, connection, probe)} />
      <div className="button-row dialog__buttons">
        <button type="button" className="button button--small" onClick={close} data-autofocus>
          {t('connection.panel.close')}
        </button>
      </div>
    </Dialog>
  );
}

/** Pings often while the panel is open. */
function useWatching(connection: ServerConnection) {
  useEffect(() => {
    connection.watch(true);
    return () => connection.watch(false);
  }, [connection]);
}

/** Asks the main process for the server's versions once the panel opens. */
function useServerProbe(origin: string): ServerProbe | undefined {
  const { bridge } = useServices();
  const [probe, setProbe] = useState<ServerProbe>();
  useEffect(() => {
    let live = true;
    const show = (result: Result<ServerProbe>) => {
      if (live && result.ok) {
        setProbe(result.value);
      }
    };
    bridge.servers.probe(origin).then(show, (error: unknown) => {
      console.error('Could not probe the server', error);
    });
    return () => {
      live = false;
    };
  }, [bridge, origin]);
  return probe;
}

function stateLine(t: Translate, snapshot: LinkSnapshot, now: number): string {
  const { connectedAt } = snapshot;
  return connectedAt === undefined
    ? t('connection.panel.notConnected')
    : t('connection.panel.connectedFor', { duration: formatDuration(t, now - connectedAt) });
}

/** A duration in its largest whole unit: seconds, minutes or hours. */
export function formatDuration(t: Translate, ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  if (seconds < 60) {
    return t('connection.duration.seconds', { count: seconds });
  }
  if (seconds < 3600) {
    return t('connection.duration.minutes', { count: Math.floor(seconds / 60) });
  }
  return t('connection.duration.hours', { count: Math.floor(seconds / 3600) });
}

function LatencySection({ snapshot, now }: { snapshot: LinkSnapshot; now: number }) {
  const { t } = useI18n();
  const samples = recent(snapshot.samples, now);
  const { current, average, jitter } = summarize(samples);
  const ms = (value: number | undefined) =>
    value === undefined
      ? t('connection.panel.noValue')
      : t('connection.panel.milliseconds', { value: Math.round(value) });
  return (
    <section className="network-panel__section">
      <h3 className="section-title">{t('connection.panel.latency')}</h3>
      <dl className="network-panel__stats network-panel__live">
        <Stat label={t('connection.panel.now')} value={ms(current)} />
        <Stat label={t('connection.panel.average')} value={ms(average)} />
        <Stat label={t('connection.panel.jitter')} value={ms(jitter)} />
      </dl>
      {samples.length === 0 ? (
        <p className="network-panel__note">{t('connection.panel.noSamples')}</p>
      ) : (
        <Sparkline samples={samples} now={now} label={t('connection.panel.sparkline')} />
      )}
    </section>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="network-panel__stat">
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

/** A fact: its label, its value, and a class for the value (`origin` is masked in screenshots). */
type Row = readonly [label: string, value: string | number, className?: string];

/** A titled list of facts: the unit the panel is made of. */
function PanelSection({ title, rows }: { title: string; rows: readonly Row[] }) {
  return (
    <section className="network-panel__section">
      <h3 className="section-title">{title}</h3>
      <dl className="network-panel__facts">
        {rows.map(([label, value, className]) => (
          <div key={label} className="network-panel__fact">
            <dt>{label}</dt>
            <dd className={className}>{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function linkRows(t: Translate, snapshot: LinkSnapshot, origin: string): Row[] {
  const secure = origin.startsWith('https:');
  return [
    [t('connection.panel.reconnects'), snapshot.reconnects],
    [
      t('connection.panel.transport'),
      t(secure ? 'connection.panel.transportSecure' : 'connection.panel.transportPlain'),
    ],
  ];
}

function serverRows(
  t: Translate,
  connection: ServerConnection,
  probe: ServerProbe | undefined,
): Row[] {
  const { origin, fingerprint } = connection.server;
  const version = { version: CLIENT_PROTOCOL };
  const protocol = probe
    ? t('connection.panel.protocolRange', { ...version, ...probe.protocol })
    : t('connection.panel.protocolValue', version);
  return [
    [t('connection.panel.origin'), origin, 'origin'],
    [t('connection.panel.fingerprint'), fingerprint, 'network-panel__code'],
    [t('connection.panel.protocol'), protocol],
    [
      t('connection.panel.softwareVersion'),
      probe?.softwareVersion || t('connection.panel.unknown'),
    ],
  ];
}
