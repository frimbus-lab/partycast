// A QR code of a pairing link, drawn as one SVG path (lean-qr) in the theme's ink on its
// surface, with the four-module quiet zone scanners need.

import { generate } from 'lean-qr';
import { toSvgPath } from 'lean-qr/extras/svg';
import { useMemo } from 'react';

const QUIET_ZONE = 4;

export function QrCode({ text, label }: { text: string; label: string }) {
  const { size, path } = useMemo(() => {
    const code = generate(text);
    return { size: code.size, path: toSvgPath(code) };
  }, [text]);
  const side = size + 2 * QUIET_ZONE;
  return (
    <svg
      className="qr-code"
      role="img"
      aria-label={label}
      viewBox={`${-QUIET_ZONE} ${-QUIET_ZONE} ${side} ${side}`}
      shapeRendering="crispEdges"
    >
      <rect
        className="qr-code__ground"
        x={-QUIET_ZONE}
        y={-QUIET_ZONE}
        width={side}
        height={side}
      />
      <path className="qr-code__modules" d={path} />
    </svg>
  );
}
