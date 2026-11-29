// Colours for themes: parsing what a theme author may write into one normal form,
// `#rrggbb`, and the WCAG 2.2 contrast ratio between two colours. Accent tweaks derive
// readable colours by moving one along its OKLCH lightness until it contrasts enough.
// Pure and dependency-free, so the main process, the renderer and the theme check share it.

/** A colour in its normal form: `#rrggbb`, lower case. */
export type Hex = `#${string}`;

const HEX = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;
const RGB = /^rgb\(\s*(\d{1,3})\s*[, ]\s*(\d{1,3})\s*[, ]\s*(\d{1,3})\s*\)$/i;

/**
 * `text` as `#rrggbb`, if it is `#rgb`, `#rrggbb` or `rgb(r, g, b)` with channels up to
 * 255. Nothing else is a colour here: no names, no alpha, no functions that compute.
 */
export function parseColor(text: string): Hex | undefined {
  const trimmed = text.trim();
  const hex = HEX.exec(trimmed)?.[1];
  if (hex) {
    const full = hex.length === 3 ? [...hex].map((digit) => digit + digit).join('') : hex;
    return `#${full.toLowerCase()}`;
  }
  const rgb = RGB.exec(trimmed);
  const channels = rgb?.slice(1, 4).map(Number);
  if (!channels || channels.some((channel) => channel > 255)) {
    return undefined;
  }
  return toHex(channels.map((channel) => channel / 255) as unknown as Rgb);
}

/** sRGB channels from 0 to 1. */
type Rgb = readonly [number, number, number];

function channelsOf(color: Hex): Rgb {
  return [1, 3, 5].map(
    (at) => Number.parseInt(color.slice(at, at + 2), 16) / 255,
  ) as unknown as Rgb;
}

function toHex(rgb: Rgb): Hex {
  const byte = (value: number) =>
    Math.round(Math.min(1, Math.max(0, value)) * 255)
      .toString(16)
      .padStart(2, '0');
  return `#${rgb.map(byte).join('')}`;
}

const linear = (c: number) => (c <= 0.040_45 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const gamma = (c: number) => (c <= 0.003_130_8 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055);

/** Relative luminance (WCAG 2.2). */
export function luminance(color: Hex): number {
  const [r, g, b] = channelsOf(color).map(linear) as unknown as Rgb;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** The contrast ratio of two colours, from 1 to 21. */
export function contrast(a: Hex, b: Hex): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (light + 0.05) / (dark + 0.05);
}

/** OKLab, from linear sRGB (Björn Ottosson's matrices). */
function toOklab(color: Hex): Rgb {
  const [r, g, b] = channelsOf(color).map(linear) as unknown as Rgb;
  const l = Math.cbrt(0.412_221_470_8 * r + 0.536_332_536_3 * g + 0.051_445_992_9 * b);
  const m = Math.cbrt(0.211_903_498_2 * r + 0.680_699_545_1 * g + 0.107_396_956_6 * b);
  const s = Math.cbrt(0.088_302_461_9 * r + 0.281_718_837_6 * g + 0.629_978_700_5 * b);
  return [
    0.210_454_255_3 * l + 0.793_617_785 * m - 0.004_072_046_8 * s,
    1.977_998_495_1 * l - 2.428_592_205 * m + 0.450_593_709_9 * s,
    0.025_904_037_1 * l + 0.782_771_766_2 * m - 0.808_675_766 * s,
  ];
}

function fromOklab([lightness, a, b]: Rgb): Hex {
  const l = (lightness + 0.396_337_777_4 * a + 0.215_803_757_3 * b) ** 3;
  const m = (lightness - 0.105_561_345_8 * a - 0.063_854_172_8 * b) ** 3;
  const s = (lightness - 0.089_484_177_5 * a - 1.291_485_548 * b) ** 3;
  return toHex([
    gamma(4.076_741_662_1 * l - 3.307_711_591_3 * m + 0.230_969_929_2 * s),
    gamma(-1.268_438_004_6 * l + 2.609_757_401_1 * m - 0.341_319_396_5 * s),
    gamma(-0.004_196_086_3 * l - 0.703_418_614_7 * m + 1.707_614_701 * s),
  ]);
}

/**
 * `color`, lightened or darkened as little as needed to contrast with `background` by
 * `ratio`, keeping its hue; black or white if no lightness of that hue is enough.
 */
export function withContrast(color: Hex, background: Hex, ratio: number): Hex {
  if (contrast(color, background) >= ratio) {
    return color;
  }
  const [lightness, a, b] = toOklab(color);
  const lighter = luminance(background) < 0.18;
  for (let step = 1; step <= 100; step += 1) {
    const next = lighter ? lightness + step / 100 : lightness - step / 100;
    const candidate = fromOklab([Math.min(1, Math.max(0, next)), a, b]);
    if (contrast(candidate, background) >= ratio) {
      return candidate;
    }
  }
  return lighter ? '#ffffff' : '#000000';
}

/** Black or white, whichever contrasts more with `background`: text on a fill. */
export function onColor(background: Hex): Hex {
  return contrast('#000000', background) >= contrast('#ffffff', background) ? '#000000' : '#ffffff';
}

/** `base` with `weight` (0 to 1) of `tint` mixed in, channel by channel in sRGB. */
export function mix(base: Hex, tint: Hex, weight: number): Hex {
  const [a, b] = [channelsOf(base), channelsOf(tint)];
  return toHex(
    a.map((channel, index) => channel + ((b[index] ?? 0) - channel) * weight) as unknown as Rgb,
  );
}
