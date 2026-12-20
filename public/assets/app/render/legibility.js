/**
 * How dark the card glass has to be for its text to stay readable over
 * whatever is behind it. Contrast maths follow WCAG 2. No DOM.
 */

export const GLASS_RGB = [12, 14, 18];
export const TEXT_RGB = [231, 233, 234];
export const MUTED_RGB = [139, 152, 165];
export const MUTED_BRIGHT_RGB = [190, 199, 208];
/** Least contrast for any text on a card. */
export const TARGET_RATIO = 4.5;
/** What the post itself gets, since it is read in motion and in daylight. */
export const BODY_RATIO = 9;

function channel(v) {
  const c = v / 255;
  return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

export function luminance(rgb) {
  return 0.2126 * channel(rgb[0]) + 0.7152 * channel(rgb[1]) + 0.0722 * channel(rgb[2]);
}

export function contrast(a, b) {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

export function mix(top, under, alpha) {
  return [0, 1, 2].map((i) => top[i] * alpha + under[i] * (1 - alpha));
}

/**
 * Smallest glass opacity that keeps `text` at `ratio` over a backdrop of the
 * given brightness (0 black to 1 white).
 */
export function requiredAlpha(brightness, text = TEXT_RGB, ratio = TARGET_RATIO) {
  const level = Math.max(0, Math.min(1, brightness)) * 255;
  const under = [level, level, level];
  if (contrast(text, under) >= ratio) return 0;
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 14; i++) {
    const mid = (lo + hi) / 2;
    if (contrast(text, mix(GLASS_RGB, under, mid)) >= ratio) hi = mid;
    else lo = mid;
  }
  return hi;
}

/**
 * Pick the glass for a scene. `bright` is the brightness of the lighter parts of
 * the backdrop, `floor` is the opacity the user asked for (0 to 1).
 * Secondary text switches to a lighter tone on bright scenes rather than forcing
 * the glass nearly opaque.
 */
export function chooseGlass(bright, floor = 0.72) {
  const body = requiredAlpha(bright, TEXT_RGB, BODY_RATIO);
  const mutedDark = requiredAlpha(bright, MUTED_RGB);
  const brightText = mutedDark > Math.max(floor, body) + 0.04;
  const muted = brightText ? requiredAlpha(bright, MUTED_BRIGHT_RGB) : mutedDark;
  const alpha = Math.min(0.97, Math.max(floor, body, muted));
  return { alpha, brightText };
}
