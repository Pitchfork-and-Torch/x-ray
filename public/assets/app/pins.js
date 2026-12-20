/** Pinning freezes a card at a direction in the room. Directions, not a scan. */

export function pinCard(card, angles) {
  if (!card || typeof card !== "object") return null;
  return {
    ...card,
    az: Number(angles && angles.az) || 0,
    el: Number(angles && angles.el) || 0,
    pinned: true,
    plane: card.plane || "near",
  };
}

/** Send a pinned card back to the stream. */
export function unpinCard(card) {
  if (!card || typeof card !== "object") return null;
  return { ...card, pinned: false };
}

/**
 * Nudge a new pin so it does not land on top of one that is already there.
 * `gap` is how far apart two pins must be, in degrees: one number, or
 * `{ az, el }` when a card is wider than it is tall. Tries above and below the
 * asked-for spot, nearest first. Returns the angles to use.
 */
export function clearSpot(angles, taken, gap = 9) {
  const az = Number(angles && angles.az) || 0;
  const el = Number(angles && angles.el) || 0;
  const gapAz = Math.max(1, Number(gap && gap.az != null ? gap.az : gap) || 9);
  const gapEl = Math.max(1, Number(gap && gap.el != null ? gap.el : gap) || 9);
  const list = Array.isArray(taken) ? taken : [];
  const hit = (atEl) =>
    list.some((other) => {
      const dAz = ((((Number(other.az) || 0) - az + 540) % 360) + 360) % 360 - 180;
      return Math.abs(dAz) < gapAz && Math.abs((Number(other.el) || 0) - atEl) < gapEl;
    });
  for (const step of [0, 1, -1, 2, -2, 3, -3, 4, -4]) {
    const atEl = el + step * gapEl;
    if (Math.abs(atEl) > 40) continue;
    if (!hit(atEl)) return { az, el: Math.round(atEl * 10) / 10 };
  }
  return { az, el };
}
