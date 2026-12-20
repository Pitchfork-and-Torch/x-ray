/**
 * Where the rear camera is looking, from raw orientation readings.
 *
 * Raw alpha/beta/gamma are Euler angles that fold over themselves when the phone
 * is held upright, which is exactly how people hold it here. Going through the
 * rotation matrix and reading the camera's forward vector gives a heading, pitch,
 * and roll that stay continuous in that pose.
 *
 * Earth frame: x east, y north, z up. Device frame: x right, y top, z out of the screen.
 * Heading is clockwise from north. Pitch is up from the horizon. Roll is clockwise
 * as the user sees it. All angles are degrees.
 */

const RAD = Math.PI / 180;
const DEG = 180 / Math.PI;

/** Below this much horizontal reach the camera is pointing at the floor or the sky. */
const POLE = 0.12;

export function wrap180(deg) {
  let d = ((Number(deg) || 0) + 180) % 360;
  if (d < 0) d += 360;
  return d - 180;
}

/** Continue `prev` toward `next` along the short way round, without a 360 jump. */
export function unwrapAngle(prev, next) {
  return prev + wrap180(next - prev);
}

/** Row-major 3x3 for the deviceorientation convention R = Rz(alpha) Rx(beta) Ry(gamma). */
export function matrixFromEuler(alpha, beta, gamma) {
  const a = (Number(alpha) || 0) * RAD;
  const b = (Number(beta) || 0) * RAD;
  const g = (Number(gamma) || 0) * RAD;
  const cA = Math.cos(a);
  const sA = Math.sin(a);
  const cB = Math.cos(b);
  const sB = Math.sin(b);
  const cG = Math.cos(g);
  const sG = Math.sin(g);
  return [
    cA * cG - sA * sB * sG,
    -cB * sA,
    cG * sA * sB + cA * sG,
    cG * sA + cA * sB * sG,
    cA * cB,
    sA * sG - cA * cG * sB,
    -cB * sG,
    sB,
    cB * cG,
  ];
}

/** Row-major 3x3 from a unit quaternion [x, y, z, w] (Generic Sensor API order). */
export function matrixFromQuaternion(q) {
  const x = Number(q && q[0]) || 0;
  const y = Number(q && q[1]) || 0;
  const z = Number(q && q[2]) || 0;
  const w = q && q[3] != null ? Number(q[3]) : 1;
  const n = Math.hypot(x, y, z, w) || 1;
  const qx = x / n;
  const qy = y / n;
  const qz = z / n;
  const qw = w / n;
  return [
    1 - 2 * (qy * qy + qz * qz),
    2 * (qx * qy - qz * qw),
    2 * (qx * qz + qy * qw),
    2 * (qx * qy + qz * qw),
    1 - 2 * (qx * qx + qz * qz),
    2 * (qy * qz - qx * qw),
    2 * (qx * qz - qy * qw),
    2 * (qy * qz + qx * qw),
    1 - 2 * (qx * qx + qy * qy),
  ];
}

/**
 * Camera look direction from a device rotation matrix.
 * `screenAngle` is screen.orientation.angle, so landscape reads level too.
 */
export function lookFromMatrix(m, screenAngle = 0) {
  const xr = [m[0], m[3], m[6]];
  const yr = [m[1], m[4], m[7]];
  const fwd = [-m[2], -m[5], -m[8]];
  const t = (Number(screenAngle) || 0) * RAD;
  const ct = Math.cos(t);
  const st = Math.sin(t);
  const right = [ct * xr[0] - st * yr[0], ct * xr[1] - st * yr[1], ct * xr[2] - st * yr[2]];
  const up = [st * xr[0] + ct * yr[0], st * xr[1] + ct * yr[1], st * xr[2] + ct * yr[2]];

  const pitch = Math.asin(Math.max(-1, Math.min(1, fwd[2]))) * DEG;
  const reach = Math.hypot(fwd[0], fwd[1]);

  if (reach <= POLE) {
    // Straight down or up: the top edge of the screen carries the heading instead.
    const s = fwd[2] < 0 ? 1 : -1;
    return { heading: Math.atan2(s * up[0], s * up[1]) * DEG, pitch, roll: 0, pole: true };
  }

  const heading = Math.atan2(fwd[0], fwd[1]) * DEG;
  const hx = fwd[1] / reach;
  const hy = -fwd[0] / reach;
  const ux = hy * fwd[2];
  const uy = -hx * fwd[2];
  const uz = hx * fwd[1] - hy * fwd[0];
  const alongHorizon = right[0] * hx + right[1] * hy;
  const alongUp = right[0] * ux + right[1] * uy + right[2] * uz;
  const roll = Math.atan2(-alongUp, alongHorizon) * DEG;
  return { heading, pitch, roll, pole: false };
}

export function lookFromEuler(alpha, beta, gamma, screenAngle = 0) {
  return lookFromMatrix(matrixFromEuler(alpha, beta, gamma), screenAngle);
}

export function lookFromQuaternion(q, screenAngle = 0) {
  return lookFromMatrix(matrixFromQuaternion(q), screenAngle);
}
