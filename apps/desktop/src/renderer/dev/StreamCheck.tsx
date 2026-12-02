import { useEffect, useRef, useState } from 'react';

import type { DesktopApi } from '../../shared/api';
import { type StreamCheck as Check, type StreamStats, startStreamCheck } from './stream-check';

/** Screen-share quality presets, in megabits per second. */
const PRESETS = [8, 12, 20] as const;

/**
 * The main process's share picker: `pick` asks it for the screen to capture (ADR 0008);
 * once the check runs, `settled` closes it, and a failure the page shows itself closes
 * it with `cancel` (ADR 0036).
 */
export type StreamCheckCapture = Pick<DesktopApi['capture'], 'pick' | 'settled' | 'cancel'>;

export function StreamCheck({ capture }: { capture: StreamCheckCapture }) {
  const [mbps, setMbps] = useState<number>(PRESETS[1]);
  const [stats, setStats] = useState<StreamStats>();
  const [error, setError] = useState<string>();
  const [phase, setPhase] = useState<'idle' | 'starting' | 'running'>('idle');
  const check = useRef<Check | undefined>(undefined);
  const mounted = useRef(true);

  useEffect(
    () => () => {
      mounted.current = false;
      check.current?.stop();
    },
    [],
  );

  const stop = () => {
    check.current?.stop();
    check.current = undefined;
    setPhase('idle');
  };

  const start = async () => {
    setError(undefined);
    setStats(undefined);
    setPhase('starting');
    try {
      if (!(await capture.pick({ audio: false })).ok) {
        setPhase('idle');
        return;
      }
      const started = await startStreamCheck(mbps * 1_000_000, setStats);
      if (!mounted.current) {
        started.stop();
        return;
      }
      check.current = started;
      setPhase('running');
      void capture.settled({ ok: true }).catch(() => undefined);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      setPhase('idle');
      await capture.cancel().catch(() => undefined);
    }
  };

  return (
    <section className="stream-check" aria-labelledby="stream-check-title">
      <h2 id="stream-check-title">Stream check</h2>
      <p className="muted">
        Encodes your primary screen at 1080p60 the way a screen share is sent, without a server.
        Play a game or a video while it runs: a still screen needs almost no bitrate.
      </p>
      <div className="controls">
        <label>
          Quality{' '}
          <select
            value={mbps}
            disabled={phase !== 'idle'}
            onChange={(event) => setMbps(Number(event.target.value))}
          >
            {PRESETS.map((preset) => (
              <option key={preset} value={preset}>
                {preset} Mbps
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          disabled={phase === 'starting'}
          onClick={phase === 'running' ? stop : start}
        >
          {phase === 'running' ? 'Stop' : 'Start'}
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
      {stats && <StatsTable stats={stats} />}
    </section>
  );
}

function StatsTable({ stats }: { stats: StreamStats }) {
  const hardware = stats.hardware === undefined ? 'unknown' : stats.hardware ? 'yes' : 'no';
  const rows: [string, string][] = [
    ['Encoder', `${stats.encoder} (hardware: ${hardware})`],
    ['Codec', stats.codec],
    ['Resolution', `${stats.width}×${stats.height}`],
    ['Frame rate', `${stats.fps} fps`],
    ['Bitrate', `${(stats.kbps / 1000).toFixed(1)} Mbps`],
    ['Encode time', `${stats.encodeMs.toFixed(1)} ms per frame`],
    ['Limited by', stats.limitation],
  ];
  return (
    <dl className="stats" aria-live="polite">
      {rows.map(([name, value]) => (
        <div key={name}>
          <dt>{name}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}
