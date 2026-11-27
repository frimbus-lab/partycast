// The round trips of the last minute as a line: time across, milliseconds up, scaled to
// the slowest one. The numbers above it carry the same information in text.

import { type RoundTrip, STATS_WINDOW_MS } from '../connection/link-stats';

const WIDTH = 240;
const HEIGHT = 48;
const PAD = 4;
/** The scale never shrinks below this, so a calm line stays low. */
const MIN_SCALE_MS = 50;

export function sparklinePoints(samples: readonly RoundTrip[], now: number): string {
  const top = Math.max(MIN_SCALE_MS, ...samples.map((sample) => sample.ms));
  return samples
    .map(({ at, ms }) => {
      const x = ((at - (now - STATS_WINDOW_MS)) / STATS_WINDOW_MS) * WIDTH;
      const y = HEIGHT - PAD - (ms / top) * (HEIGHT - 2 * PAD);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
}

export function Sparkline({
  samples,
  now,
  label,
}: {
  samples: readonly RoundTrip[];
  now: number;
  label: string;
}) {
  return (
    <svg
      className="sparkline"
      viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
      preserveAspectRatio="none"
      role="img"
      aria-label={label}
    >
      <line className="sparkline__base" x1="0" x2={WIDTH} y1={HEIGHT - PAD} y2={HEIGHT - PAD} />
      {samples.length > 1 ? (
        <polyline className="sparkline__line" points={sparklinePoints(samples, now)} />
      ) : null}
    </svg>
  );
}
