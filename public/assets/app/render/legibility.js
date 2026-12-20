/**
 * The card glass: how see-through it is, how much it frosts what is behind it,
 * and how text stays readable on it. Contrast maths follow WCAG 2. No DOM.
 *
 * The person's Glass blend setting is the glass. Nothing here raises it unless
 * they turned on Bright-scene auto-tint or High contrast. Readability on clear
 * glass comes from a dark edge drawn behind the text itself (Text shadow), not
 * from darkening the whole card.
 */

export const GLASS_RGB = [12, 14, 18];
export const TEXT_RGB = [231, 233, 234];
export const MUTED_RGB = [139, 152, 165];
export const MUTED_BRIGHT_RGB = [190, 199, 208];
/** Least contrast for any text on a card. */
export const TARGET_RATIO = 4.5;
/** What the post itself gets when the glass alone has to carry it. */
export const BODY_RATIO = 9;

/** The range of the Glass blend slider, as opacity. */
export const GLASS_MIN = 0.1;
export const GLASS_MAX = 0.85;
export const GLASS_DEFAULT = 0.4;
/** With Text shadow on, auto-tint adds at most this much to the chosen blend. */
export const TINT_LIFT = 0.2;
/** How much of the backdrop the dark edge behind a glyph covers at full strength. */
export const HALO_COVER = 0.86;
const HIGH_CONTRAST_ALPHA = 0.92;
const MAX_BLUR_PX = 16;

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

function clamp01(v) {
  return Math.max(0, Math.min(1, v));
}

function grey(brightness) {
  const level = clamp01(brightness) * 255;
  return [level, level, level];
}

/** A stored Glass blend setting (percent) as an opacity inside the slider's range. */
export function glassFromPercent(percent) {
  const n = Number(percent);
  if (!Number.isFinite(n)) return GLASS_DEFAULT;
  return Math.max(GLASS_MIN, Math.min(GLASS_MAX, n / 100));
}

/**
 * Smallest glass opacity that keeps `text` at `ratio` over a backdrop of the
 * given brightness (0 black to 1 white).
 */
export function requiredAlpha(brightness, text = TEXT_RGB, ratio = TARGET_RATIO) {
  const under = grey(brightness);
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

/** What the glass looks like over a backdrop of the given brightness. */
export function surfaceColor(brightness, alpha) {
  return mix(GLASS_RGB, grey(brightness), alpha);
}

/** The colour right behind a glyph once the text shadow is drawn at `strength` (0 to 1). */
export function haloColor(surface, strength) {
  return mix([0, 0, 0], surface, HALO_COVER * clamp01(strength));
}

/**
 * How strong the text shadow should be, 0 to 1. Faint where the glass is
 * already dark, full where text would otherwise sit on something light.
 */
export function shadowStrength(brightness, alpha) {
  const ratio = contrast(TEXT_RGB, surfaceColor(brightness, alpha));
  return 0.35 + 0.65 * clamp01((12 - ratio) / 7.5);
}

/** Backdrop blur in CSS pixels: none on clear glass, full frost at the top of the range. */
export function frostBlur(alpha) {
  const t = clamp01((alpha - 0.12) / (GLASS_MAX - 0.12));
  return Math.round(MAX_BLUR_PX * t * t * (3 - 2 * t) * 10) / 10;
}

/**
 * Pick the glass for a scene.
 *
 * `bright` is the brightness of the lighter parts of the backdrop (0 to 1).
 * Options: `glass` the chosen blend as opacity, `textShadow`, `autoTint`,
 * `highContrast`, `ghost` (no glass at all, text only).
 *
 * Returns { alpha, brightText, shadow, blur }.
 */
export function chooseGlass(bright, options = {}) {
  const glass = Math.max(0, Math.min(1, options.glass == null ? GLASS_DEFAULT : options.glass));
  const textShadow = options.textShadow !== false;

  if (options.ghost) {
    return { alpha: 0, brightText: true, shadow: 1, blur: 0 };
  }

  let alpha = glass;
  if (options.highContrast) {
    alpha = Math.max(HIGH_CONTRAST_ALPHA, requiredAlpha(bright, TEXT_RGB, BODY_RATIO));
  } else if (options.autoTint && textShadow) {
    // The shadow does the heavy lifting, so the tint only nudges.
    alpha = Math.min(Math.max(glass, requiredAlpha(bright, TEXT_RGB, TARGET_RATIO)), glass + TINT_LIFT);
  } else if (options.autoTint) {
    // No shadow to lean on: darken until the glass alone carries the text.
    const body = requiredAlpha(bright, TEXT_RGB, BODY_RATIO);
    const mutedDark = requiredAlpha(bright, MUTED_RGB);
    const lift = mutedDark > Math.max(glass, body) + 0.04;
    alpha = Math.max(glass, body, lift ? requiredAlpha(bright, MUTED_BRIGHT_RGB) : mutedDark);
  }
  alpha = Math.min(0.97, alpha);

  const surface = surfaceColor(bright, alpha);
  return {
    alpha,
    // Secondary text switches to a lighter tone once the dimmer one would wash out.
    brightText: contrast(MUTED_RGB, surface) < TARGET_RATIO,
    shadow: textShadow ? shadowStrength(bright, alpha) : 0,
    blur: frostBlur(alpha),
  };
}
