// The tray icon's variants (ADR 0008, 0014), painted into the app icon's bitmap so no
// second image ships with the app: the "live" icon, with a red dot in its corner while
// the microphone, the screen or the camera is live; and macOS's template image for the
// menu bar, which the system tints to match it.

/** Discord-like red, as blue, green, red, alpha: Electron bitmaps are BGRA. */
const RED = [0x45, 0x42, 0xed, 0xff] as const;
/** A transparent ring around the dot keeps it apart from the icon under it. */
const RING = 0.08;
const RADIUS = 0.22;

/**
 * A copy of `bitmap`, a `size`×`size` BGRA image, with the dot in its bottom-right
 * corner. Pixels in the ring around the dot turn transparent.
 */
export function withLiveDot(bitmap: Uint8Array, size: number): Uint8Array {
  if (bitmap.length !== size * size * 4) {
    throw new RangeError('Not a square BGRA bitmap of that size');
  }
  const out = Uint8Array.from(bitmap);
  const radius = size * RADIUS;
  const ring = radius + Math.max(1, size * RING);
  const centre = size - ring;
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const distance = Math.hypot(x + 0.5 - centre, y + 0.5 - centre);
      const offset = (y * size + x) * 4;
      if (distance <= radius) {
        out.set(RED, offset);
      } else if (distance <= ring) {
        out.fill(0, offset, offset + 4);
      }
    }
  }
  return out;
}

/**
 * A copy of `bitmap` (BGRA) as a macOS template image: black, keeping only each pixel's
 * coverage, which the menu bar draws in its own colour.
 */
export function asTemplate(bitmap: Uint8Array): Uint8Array {
  const out = new Uint8Array(bitmap.length);
  for (let offset = 3; offset < bitmap.length; offset += 4) {
    out[offset] = bitmap[offset] ?? 0;
  }
  return out;
}
