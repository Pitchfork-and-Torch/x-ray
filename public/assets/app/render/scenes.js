/**
 * Demo scenes. Each one is a full 360 degree room painted once into a canvas,
 * then slid around by the view so it behaves like a place you can turn in.
 * Painted from code, so the demo works offline and ships no images.
 *
 * Layout is linear in angle: x follows azimuth, y follows elevation.
 */

export const SCENES = [
  { id: "studio", name: "Studio" },
  { id: "neon", name: "Neon street" },
  { id: "dusk", name: "Dusk coast" },
  { id: "day", name: "Daylight" },
];

/** Extra scene on each side of the full turn so the view never runs off the edge. */
const MARGIN = 55;
const EL_TOP = 60;
const EL_SPAN = 120;
const TAU = Math.PI * 2;

export function sceneName(id) {
  const hit = SCENES.find((s) => s.id === id);
  return hit ? hit.name : SCENES[0].name;
}

export function nextSceneId(id) {
  const i = SCENES.findIndex((s) => s.id === id);
  return SCENES[(i + 1) % SCENES.length].id;
}

export function sceneGeometry(P) {
  return {
    P,
    tile: 360 * P,
    width: (360 + MARGIN * 2) * P,
    height: EL_SPAN * P,
    X: (az) => (az + 180 + MARGIN) * P,
    Y: (el) => (EL_TOP - el) * P,
  };
}

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Run a layer three times, one full turn apart, so it meets itself at the seam. */
function tiled(ctx, g, seed, layer) {
  for (let k = -1; k <= 1; k++) {
    ctx.save();
    ctx.translate(k * g.tile, 0);
    layer(rng(seed));
    ctx.restore();
  }
}

function vertical(ctx, g, stops, el0 = EL_TOP, el1 = EL_TOP - EL_SPAN) {
  const grad = ctx.createLinearGradient(0, g.Y(el0), 0, g.Y(el1));
  for (const [at, color] of stops) grad.addColorStop(at, color);
  ctx.fillStyle = grad;
  ctx.fillRect(0, g.Y(el0), g.width, g.Y(el1) - g.Y(el0));
}

function glow(ctx, x, y, radius, color, squash = 1) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(1, squash);
  const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, radius);
  grad.addColorStop(0, color);
  grad.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(0, 0, radius, 0, TAU);
  ctx.fill();
  ctx.restore();
}

/** Smooth ridge line that repeats exactly once per full turn. */
function ridge(az, terms) {
  const a = (az * Math.PI) / 180;
  let v = 0;
  for (const [k, amp, phase] of terms) v += Math.sin(a * k + phase) * amp;
  return v;
}

function floorGrid(ctx, g, junction, color, alpha) {
  const { P, X, Y } = g;
  ctx.save();
  ctx.lineWidth = Math.max(1, P / 8);
  for (const r of [1.15, 1.5, 2, 2.8, 4.2, 7]) {
    const el = -(Math.atan(1.45 / r) * 180) / Math.PI;
    if (el > junction) continue;
    ctx.strokeStyle = color;
    ctx.globalAlpha = alpha;
    ctx.beginPath();
    ctx.moveTo(X(-180), Y(el));
    ctx.lineTo(X(180), Y(el));
    ctx.stroke();
  }
  for (let az = -180; az < 180; az += 15) {
    const grad = ctx.createLinearGradient(0, Y(junction), 0, Y(-60));
    grad.addColorStop(0, "rgba(0,0,0,0)");
    grad.addColorStop(0.25, color);
    grad.addColorStop(1, color);
    ctx.strokeStyle = grad;
    ctx.globalAlpha = alpha;
    ctx.beginPath();
    ctx.moveTo(X(az), Y(junction));
    ctx.lineTo(X(az), Y(-60));
    ctx.stroke();
  }
  ctx.restore();
}

/* ---------- Studio: a dark round gallery with landmarks on every wall ---------- */

function paintStudio(ctx, g) {
  const { P, X, Y } = g;
  const CEIL = 40;
  const FLOOR = -16;

  vertical(ctx, g, [[0, "#040507"], [1, "#0b0e14"]], EL_TOP, CEIL);
  vertical(ctx, g, [[0, "#141923"], [0.55, "#181e2a"], [1, "#0f1219"]], CEIL, FLOOR);
  vertical(ctx, g, [[0, "#0d1016"], [1, "#030304"]], FLOOR, EL_TOP - EL_SPAN);

  tiled(ctx, g, 11, () => {
    // Wall panels.
    ctx.fillStyle = "rgba(255,255,255,0.035)";
    for (let az = -180; az < 180; az += 30) ctx.fillRect(X(az), Y(CEIL), Math.max(1, P / 6), Y(FLOOR) - Y(CEIL));

    // Track lights and the pools they throw on the wall.
    for (let az = -157.5; az < 180; az += 45) {
      glow(ctx, X(az), Y(16), 25 * P, "rgba(255,232,204,0.13)", 1.25);
      glow(ctx, X(az), Y(CEIL - 1), 5 * P, "rgba(255,244,226,0.5)", 0.6);
      ctx.fillStyle = "#fff6e6";
      ctx.fillRect(X(az) - P * 0.6, Y(CEIL) - P * 0.15, P * 1.2, P * 0.3);
    }
  });

  tiled(ctx, g, 12, (rand) => {
    // Window onto a night city, to the right.
    const wx0 = X(34);
    const wx1 = X(68);
    const wy0 = Y(30);
    const wy1 = Y(-4);
    const sky = ctx.createLinearGradient(0, wy0, 0, wy1);
    sky.addColorStop(0, "#0a1633");
    sky.addColorStop(1, "#2c4a7c");
    ctx.fillStyle = sky;
    ctx.fillRect(wx0, wy0, wx1 - wx0, wy1 - wy0);
    ctx.save();
    ctx.beginPath();
    ctx.rect(wx0, wy0, wx1 - wx0, wy1 - wy0);
    ctx.clip();
    glow(ctx, X(60), Y(22), 7 * P, "rgba(214,228,255,0.5)");
    ctx.fillStyle = "#eef3ff";
    ctx.beginPath();
    ctx.arc(X(60), Y(22), 1.5 * P, 0, TAU);
    ctx.fill();
    for (let i = 0; i < 90; i++) {
      const hue = rand() < 0.6 ? "255,214,160" : "150,214,255";
      ctx.fillStyle = `rgba(${hue},${0.25 + rand() * 0.5})`;
      ctx.beginPath();
      ctx.arc(X(34 + rand() * 34), Y(-3 + rand() * 9), (0.15 + rand() * 0.45) * P, 0, TAU);
      ctx.fill();
    }
    ctx.restore();
    ctx.strokeStyle = "#05070b";
    ctx.lineWidth = P * 0.55;
    ctx.strokeRect(wx0, wy0, wx1 - wx0, wy1 - wy0);
    ctx.lineWidth = P * 0.3;
    ctx.beginPath();
    ctx.moveTo(X(51), wy0);
    ctx.lineTo(X(51), wy1);
    ctx.moveTo(wx0, Y(14));
    ctx.lineTo(wx1, Y(14));
    ctx.stroke();
    glow(ctx, X(51), Y(-30), 26 * P, "rgba(96,140,220,0.16)", 0.5);

    // Door with warm light behind it, to the left.
    ctx.fillStyle = "#0a0c11";
    ctx.fillRect(X(-78), Y(25), 19 * P, Y(FLOOR) - Y(25));
    ctx.fillStyle = "#11141b";
    ctx.fillRect(X(-76.5), Y(23.5), 16 * P, Y(FLOOR) - Y(23.5));
    const slit = ctx.createLinearGradient(X(-61.6), 0, X(-60.4), 0);
    slit.addColorStop(0, "rgba(255,190,120,0)");
    slit.addColorStop(1, "rgba(255,200,130,0.95)");
    ctx.fillStyle = slit;
    ctx.fillRect(X(-61.6), Y(23.5), 1.2 * P, Y(FLOOR) - Y(23.5));
    ctx.fillStyle = "#c9ccd2";
    ctx.beginPath();
    ctx.arc(X(-74), Y(2), 0.35 * P, 0, TAU);
    ctx.fill();
    glow(ctx, X(-63), Y(-26), 20 * P, "rgba(255,176,104,0.2)", 0.5);

    // Framed pieces.
    const frame = (az, elTop, w, h, paint) => {
      ctx.save();
      ctx.translate(X(az - w / 2), Y(elTop));
      ctx.fillStyle = "#05070a";
      ctx.fillRect(-P * 0.4, -P * 0.4, w * P + P * 0.8, h * P + P * 0.8);
      ctx.beginPath();
      ctx.rect(0, 0, w * P, h * P);
      ctx.clip();
      paint(w * P, h * P);
      ctx.restore();
    };
    frame(-150, 24, 18, 14, (w, h) => {
      const grad = ctx.createLinearGradient(0, 0, w, h);
      grad.addColorStop(0, "#0b3a66");
      grad.addColorStop(0.55, "#1d9bf0");
      grad.addColorStop(1, "#6ff0d2");
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = "rgba(4,10,20,0.55)";
      ctx.beginPath();
      ctx.moveTo(0, h);
      ctx.lineTo(w * 0.45, h * 0.35);
      ctx.lineTo(w * 0.7, h * 0.7);
      ctx.lineTo(w, h * 0.45);
      ctx.lineTo(w, h);
      ctx.fill();
    });
    frame(150, 25, 14, 16, (w, h) => {
      ctx.fillStyle = "#1a0f24";
      ctx.fillRect(0, 0, w, h);
      const sun = ctx.createRadialGradient(w / 2, h * 0.52, 0, w / 2, h * 0.52, w * 0.42);
      sun.addColorStop(0, "#ffd27a");
      sun.addColorStop(0.6, "#ff6a5c");
      sun.addColorStop(1, "#8a2be2");
      ctx.fillStyle = sun;
      ctx.beginPath();
      ctx.arc(w / 2, h * 0.52, w * 0.36, 0, TAU);
      ctx.fill();
      ctx.fillStyle = "#1a0f24";
      for (let i = 0; i < 4; i++) ctx.fillRect(0, h * (0.58 + i * 0.08), w, h * 0.022 * (i + 1));
    });
    [-40, -32, -24].forEach((az, i) => {
      frame(az, 24, 6, 6, (w, h) => {
        ctx.fillStyle = ["#20262f", "#2a313c", "#20262f"][i];
        ctx.fillRect(0, 0, w, h);
        ctx.strokeStyle = ["#1d9bf0", "#00ba7c", "#f5a524"][i];
        ctx.lineWidth = P * 0.35;
        ctx.beginPath();
        ctx.arc(w / 2, h / 2, w * (0.18 + i * 0.07), 0, TAU);
        ctx.stroke();
      });
    });

    // Shelf and books, directly behind.
    ctx.fillStyle = "#07090d";
    ctx.fillRect(X(166), Y(6), 28 * P, P * 0.7);
    ctx.fillRect(X(166), Y(-4), 28 * P, P * 0.7);
    const spines = ["#1d9bf0", "#e7e9ea", "#f5a524", "#00ba7c", "#9b6bff", "#5b6470", "#f4515f"];
    let bx = 167;
    while (bx < 192) {
      const w = 0.7 + rand() * 0.9;
      const h = 4 + rand() * 3.4;
      ctx.fillStyle = spines[Math.floor(rand() * spines.length)];
      ctx.globalAlpha = 0.5 + rand() * 0.3;
      ctx.fillRect(X(bx), Y(6 + h), w * P, h * P);
      if (rand() < 0.8) {
        const h2 = 3.5 + rand() * 3;
        ctx.fillStyle = spines[Math.floor(rand() * spines.length)];
        ctx.fillRect(X(bx), Y(-4 + h2), w * P, h2 * P);
      }
      bx += w + 0.15 + (rand() < 0.12 ? 2.2 : 0);
    }
    ctx.globalAlpha = 1;

    // Plant.
    ctx.fillStyle = "#1b1f27";
    ctx.beginPath();
    ctx.moveTo(X(108.5), Y(-9));
    ctx.lineTo(X(115.5), Y(-9));
    ctx.lineTo(X(114.3), Y(FLOOR - 1));
    ctx.lineTo(X(109.7), Y(FLOOR - 1));
    ctx.fill();
    for (let i = 0; i < 11; i++) {
      const lean = -1 + (i / 10) * 2;
      ctx.save();
      ctx.translate(X(112), Y(-9));
      ctx.rotate(lean * 0.95);
      ctx.fillStyle = i % 2 ? "#14532d" : "#1c6b3a";
      ctx.beginPath();
      ctx.ellipse(0, -(8 + rand() * 6) * P, (1.1 + rand() * 0.6) * P, (7 + rand() * 5) * P, 0, 0, TAU);
      ctx.fill();
      ctx.restore();
    }

    // Neon sign on the far left wall.
    const sx = X(-110);
    const sy = Y(14);
    glow(ctx, sx, sy, 20 * P, "rgba(64,190,255,0.16)");
    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.shadowColor = "#39c5ff";
    ctx.shadowBlur = 2.2 * P;
    ctx.strokeStyle = "#9be3ff";
    ctx.lineWidth = 0.55 * P;
    ctx.beginPath();
    ctx.roundRect(sx - 8 * P, sy - 6 * P, 16 * P, 12 * P, 2.4 * P);
    ctx.stroke();
    ctx.shadowColor = "#ff5fa8";
    ctx.strokeStyle = "#ffc2dd";
    ctx.beginPath();
    ctx.moveTo(sx - 3 * P, sy - 3 * P);
    ctx.lineTo(sx + 3 * P, sy + 3 * P);
    ctx.moveTo(sx + 3 * P, sy - 3 * P);
    ctx.lineTo(sx - 3 * P, sy + 3 * P);
    ctx.stroke();
    ctx.restore();

    // Floor lamp in the far right corner.
    ctx.fillStyle = "#07090d";
    ctx.fillRect(X(133) - P * 0.25, Y(20), P * 0.5, Y(FLOOR) - Y(20));
    ctx.fillRect(X(133) - P * 2.2, Y(FLOOR) - P * 0.5, P * 4.4, P * 0.8);
    glow(ctx, X(133), Y(22), 16 * P, "rgba(255,206,150,0.26)");
    ctx.fillStyle = "#ffe9c9";
    ctx.beginPath();
    ctx.arc(X(133), Y(22), 2.1 * P, 0, TAU);
    ctx.fill();

    // Lamp on a low table.
    ctx.fillStyle = "#090b10";
    ctx.fillRect(X(78), Y(-10), 14 * P, P * 0.8);
    ctx.fillRect(X(79.5), Y(-10), P * 0.8, 6.5 * P);
    ctx.fillRect(X(89.5), Y(-10), P * 0.8, 6.5 * P);
    glow(ctx, X(85), Y(-4), 12 * P, "rgba(255,196,128,0.34)");
    ctx.fillStyle = "#ffe2b8";
    ctx.beginPath();
    ctx.moveTo(X(83), Y(-6.5));
    ctx.lineTo(X(87), Y(-6.5));
    ctx.lineTo(X(86), Y(-2.5));
    ctx.lineTo(X(84), Y(-2.5));
    ctx.fill();
    ctx.fillStyle = "#090b10";
    ctx.fillRect(X(84.8), Y(-6.5), P * 0.4, 3.5 * P);
  });

  tiled(ctx, g, 13, () => {
    floorGrid(ctx, g, FLOOR, "#9fc4ff", 0.05);
    // Light strips where the wall meets the floor and the ceiling.
    const strip = (el, alpha) => {
      const grad = ctx.createLinearGradient(0, Y(el) - P * 1.6, 0, Y(el) + P * 1.6);
      grad.addColorStop(0, "rgba(29,155,240,0)");
      grad.addColorStop(0.5, `rgba(76,180,255,${alpha})`);
      grad.addColorStop(1, "rgba(29,155,240,0)");
      ctx.fillStyle = grad;
      ctx.fillRect(X(-180), Y(el) - P * 1.6, g.tile, P * 3.2);
      ctx.fillStyle = `rgba(190,228,255,${alpha + 0.25})`;
      ctx.fillRect(X(-180), Y(el) - 1, g.tile, 2);
    };
    strip(FLOOR, 0.3);
    strip(CEIL, 0.12);
  });
}

/* ---------- Neon: a wet city street at night ---------- */

function paintNeon(ctx, g) {
  const { P, X, Y } = g;
  vertical(ctx, g, [[0, "#04030c"], [0.5, "#110a2b"], [0.86, "#34124f"], [1, "#6a1f6b"]], EL_TOP, 0);
  vertical(ctx, g, [[0, "#1a0d2e"], [0.3, "#0b0716"], [1, "#020205"]], 0, EL_TOP - EL_SPAN);

  const neon = ["#ff4fa3", "#35e0ff", "#ffd166", "#9b6bff", "#4dffb5"];
  const signs = [];

  tiled(ctx, g, 21, (rand) => {
    for (let i = 0; i < 260; i++) {
      ctx.fillStyle = `rgba(220,225,255,${0.15 + rand() * 0.5})`;
      const s = rand() < 0.1 ? 2 : 1;
      ctx.fillRect(X(-180 + rand() * 360), Y(18 + rand() * 42), s, s);
    }
  });

  const skyline = (seed, opts) => {
    tiled(ctx, g, seed, (rand) => {
      let az = -180;
      while (az < 180) {
        const w = Math.min(opts.w[0] + rand() * (opts.w[1] - opts.w[0]), 180 - az);
        const h = opts.h[0] + rand() * (opts.h[1] - opts.h[0]);
        ctx.fillStyle = opts.fill;
        ctx.fillRect(X(az), Y(h), w * P + 1, Y(-0.5) - Y(h));
        const cols = Math.floor(w / opts.cell[0]);
        const rows = Math.floor(h / opts.cell[1]);
        for (let c = 1; c < cols; c++) {
          for (let r = 1; r < rows; r++) {
            if (rand() > opts.lit) continue;
            const pick = rand();
            ctx.fillStyle = pick < 0.6 ? "rgba(255,214,150,0.6)" : pick < 0.85 ? "rgba(120,224,255,0.55)" : "rgba(255,130,200,0.6)";
            ctx.fillRect(
              X(az + c * opts.cell[0]) - opts.cell[0] * P * 0.22,
              Y(r * opts.cell[1]),
              opts.cell[0] * P * 0.44,
              opts.cell[1] * P * 0.4,
            );
          }
        }
        if (opts.signs && w > 6 && rand() < 0.75) {
          const color = neon[Math.floor(rand() * neon.length)];
          const tall = rand() < 0.55;
          const sw = tall ? 1.3 : 3.5 + rand() * 2.5;
          const sh = tall ? 7 + rand() * 6 : 1.8;
          const sx = az + 0.8 + rand() * Math.max(0.1, w - sw - 1.6);
          const sy = Math.min(h - 2, 6 + rand() * 12) + sh;
          ctx.save();
          ctx.shadowColor = color;
          ctx.shadowBlur = P * 3;
          ctx.fillStyle = color;
          ctx.fillRect(X(sx), Y(sy), sw * P, sh * P);
          ctx.shadowBlur = 0;
          ctx.fillStyle = "rgba(255,255,255,0.75)";
          ctx.fillRect(X(sx) + P * 0.25, Y(sy) + P * 0.25, sw * P - P * 0.5, sh * P - P * 0.5);
          ctx.restore();
          signs.push({ az: sx + sw / 2, w: sw, color });
        }
        if (opts.signs && rand() < 0.4) {
          ctx.fillStyle = "#0b0820";
          ctx.fillRect(X(az + w * 0.5), Y(h + 5), Math.max(1, P / 5), 5 * P);
          glow(ctx, X(az + w * 0.5), Y(h + 5), P * 1.1, "rgba(255,70,70,0.9)");
        }
        az += w + (opts.gap ? opts.gap[0] + rand() * (opts.gap[1] - opts.gap[0]) : 0);
      }
    });
  };
  skyline(22, { w: [3, 8], h: [7, 26], fill: "#1a1140", cell: [0.8, 1], lit: 0.3 });
  skyline(23, { w: [8, 17], h: [16, 44], fill: "#0b0820", cell: [1.4, 1.7], lit: 0.16, gap: [2, 6], signs: true });

  // Haze on the horizon and colour pooled on the wet road.
  vertical(ctx, g, [[0, "rgba(255,79,163,0)"], [0.5, "rgba(255,79,163,0.2)"], [1, "rgba(255,79,163,0)"]], 6, -7);
  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  const seen = new Set();
  for (const s of signs) {
    const key = Math.round(s.az * 10);
    if (seen.has(key)) continue;
    seen.add(key);
    for (let k = -1; k <= 1; k++) {
      const x = X(s.az) + k * g.tile;
      const w = (s.w + 2.4) * P;
      const grad = ctx.createLinearGradient(0, Y(0), 0, Y(-34));
      grad.addColorStop(0, s.color);
      grad.addColorStop(1, "rgba(0,0,0,0)");
      ctx.globalAlpha = 0.3;
      ctx.fillStyle = grad;
      ctx.fillRect(x - w / 2, Y(0), w, Y(-34) - Y(0));
    }
  }
  ctx.restore();

  tiled(ctx, g, 24, (rand) => {
    for (let i = 0; i < 520; i++) {
      const el = -1 - Math.pow(rand(), 1.6) * 52;
      const len = (1 + rand() * 5) * (1 + -el / 18);
      ctx.fillStyle = neon[Math.floor(rand() * neon.length)];
      ctx.globalAlpha = 0.05 + rand() * 0.1;
      ctx.fillRect(X(-180 + rand() * 360), Y(el), len * P, Math.max(1, P / 5));
    }
    ctx.globalAlpha = 1;
    ctx.strokeStyle = "rgba(200,220,255,0.07)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let i = 0; i < 700; i++) {
      const x = X(-180 + rand() * 360);
      const y = rand() * g.height;
      const len = (2 + rand() * 4) * P;
      ctx.moveTo(x, y);
      ctx.lineTo(x - len * 0.18, y + len);
    }
    ctx.stroke();
  });
}

/* ---------- Dusk: a deck over the sea at golden hour ---------- */

function paintDusk(ctx, g) {
  const { P, X, Y } = g;
  vertical(
    ctx,
    g,
    [[0, "#121b38"], [0.42, "#3a2f63"], [0.76, "#b4536b"], [0.93, "#f3964c"], [1, "#ffd27a"]],
    EL_TOP,
    0,
  );
  vertical(ctx, g, [[0, "#5a3f5e"], [0.12, "#2b2a4a"], [0.5, "#121830"], [1, "#05070f"]], 0, EL_TOP - EL_SPAN);

  const SUN = 38;
  tiled(ctx, g, 31, (rand) => {
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    glow(ctx, X(SUN), Y(4), 62 * P, "rgba(255,170,96,0.5)", 0.7);
    glow(ctx, X(SUN), Y(4), 16 * P, "rgba(255,226,170,0.75)");
    ctx.restore();
    ctx.fillStyle = "#fff3d2";
    ctx.beginPath();
    ctx.arc(X(SUN), Y(4), 2.3 * P, 0, TAU);
    ctx.fill();

    for (let i = 0; i < 22; i++) {
      const az = -180 + rand() * 360;
      const el = 9 + rand() * 34;
      const w = (12 + rand() * 30) * P;
      const h = (0.8 + rand() * 2) * P;
      const warm = Math.max(0, 1 - Math.abs(az - SUN) / 120);
      const grad = ctx.createLinearGradient(0, Y(el) - h, 0, Y(el) + h);
      grad.addColorStop(0, "rgba(58,48,92,0.75)");
      grad.addColorStop(1, `rgba(255,${150 + warm * 60},${120 + warm * 20},${0.45 + warm * 0.4})`);
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.ellipse(X(az), Y(el), w / 2, h, 0, 0, TAU);
      ctx.fill();
    }
  });

  const hills = (terms, base, color) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(0, g.Y(0) + 1);
    for (let px = 0; px <= g.width; px += 3) {
      const az = px / P - 180 - MARGIN;
      ctx.lineTo(px, g.Y(Math.max(0, base + ridge(az, terms))));
    }
    ctx.lineTo(g.width, g.Y(0) + 1);
    ctx.fill();
  };
  hills([[1, 2.2, 0.4], [3, 1.4, 1.9], [7, 0.8, 0.3], [13, 0.35, 2.2]], 2.6, "rgba(98,70,112,0.85)");
  hills([[2, 3.2, 2.4], [5, 1.3, 0.8], [11, 0.5, 1.1]], -0.6, "#2c2142");

  tiled(ctx, g, 32, (rand) => {
    for (let i = 0; i < 900; i++) {
      const depth = Math.pow(rand(), 1.5);
      const el = -0.6 - depth * 30;
      const len = (0.6 + rand() * 2.6) * (1 + depth * 5);
      ctx.fillStyle = `rgba(255,222,190,${0.03 + rand() * 0.07})`;
      ctx.fillRect(X(-180 + rand() * 360), Y(el), len * P, Math.max(1, (P / 6) * (1 + depth * 2)));
    }
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    for (let i = 0; i < 260; i++) {
      const depth = Math.pow(rand(), 1.3);
      const el = -0.5 - depth * 26;
      const spread = 2.5 + depth * 9;
      const len = (0.8 + rand() * 2.4) * (1 + depth * 3);
      ctx.fillStyle = `rgba(255,206,140,${0.1 + rand() * 0.3})`;
      ctx.fillRect(X(SUN + (rand() - 0.5) * spread * 2) - (len * P) / 2, Y(el), len * P, Math.max(1, (P / 5) * (1 + depth * 2)));
    }
    ctx.restore();
  });

  tiled(ctx, g, 33, () => {
    // The deck you are standing on.
    const rail = -23;
    const deck = ctx.createLinearGradient(0, Y(rail - 5), 0, Y(-60));
    deck.addColorStop(0, "#15111c");
    deck.addColorStop(1, "#050408");
    ctx.fillStyle = deck;
    ctx.fillRect(X(-180), Y(rail - 5), g.tile, Y(-60) - Y(rail - 5));
    ctx.strokeStyle = "rgba(255,190,140,0.07)";
    ctx.lineWidth = Math.max(1, P / 6);
    for (let az = -180; az < 180; az += 6) {
      ctx.beginPath();
      ctx.moveTo(X(az), Y(rail - 5));
      ctx.lineTo(X(az), Y(-60));
      ctx.stroke();
    }
    ctx.fillStyle = "#0b0910";
    ctx.fillRect(X(-180), Y(rail), g.tile, P * 0.9);
    ctx.fillRect(X(-180), Y(rail - 2.6), g.tile, P * 0.35);
    for (let az = -174; az < 180; az += 12) ctx.fillRect(X(az) - P * 0.45, Y(rail), P * 0.9, 5.4 * P);
    ctx.fillStyle = "rgba(255,196,140,0.35)";
    ctx.fillRect(X(-180), Y(rail), g.tile, Math.max(1, P / 6));

    // Palms, one on each side.
    const palm = (az, height, lean) => {
      ctx.strokeStyle = "#0b0910";
      ctx.lineCap = "round";
      ctx.lineWidth = P * 1.1;
      ctx.beginPath();
      ctx.moveTo(X(az), Y(rail - 4));
      ctx.quadraticCurveTo(X(az + lean * 0.4), Y(height * 0.4), X(az + lean), Y(height));
      ctx.stroke();
      ctx.lineWidth = P * 0.5;
      for (let i = 0; i < 11; i++) {
        const a = -Math.PI + (i / 10) * Math.PI;
        const r = (11 + (i % 3) * 3) * P;
        const tx = X(az + lean) + Math.cos(a) * r;
        const ty = Y(height) + Math.sin(a) * r * 0.55 + r * 0.42;
        ctx.beginPath();
        ctx.moveTo(X(az + lean), Y(height));
        ctx.quadraticCurveTo(X(az + lean) + Math.cos(a) * r * 0.6, Y(height) + Math.sin(a) * r * 0.9, tx, ty);
        ctx.stroke();
      }
    };
    palm(-72, 34, 5);
    palm(108, 27, -4);
    palm(-128, 22, 3);
  });
}

/* ---------- Daylight: a bright plaza, the hard case for legibility ---------- */

function paintDay(ctx, g) {
  const { P, X, Y } = g;
  vertical(ctx, g, [[0, "#3f86d2"], [0.6, "#8fc3f0"], [1, "#e8f4ff"]], EL_TOP, 0);
  vertical(ctx, g, [[0, "#e2e5e8"], [0.35, "#c6cbd0"], [1, "#9aa1a8"]], 0, EL_TOP - EL_SPAN);

  tiled(ctx, g, 41, (rand) => {
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    glow(ctx, X(-62), Y(44), 34 * P, "rgba(255,255,240,0.55)");
    ctx.restore();
    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.arc(X(-62), Y(44), 2.4 * P, 0, TAU);
    ctx.fill();

    for (let i = 0; i < 13; i++) {
      const az = -180 + rand() * 360;
      const el = 14 + rand() * 30;
      const puffs = 7 + Math.floor(rand() * 7);
      const span = 9 + rand() * 14;
      ctx.save();
      ctx.beginPath();
      ctx.rect(X(az - span), Y(el + 12), span * 2 * P, Y(el) - Y(el + 12));
      ctx.clip();
      for (let pass = 0; pass < 2; pass++) {
        ctx.fillStyle = pass ? "rgba(255,255,255,0.95)" : "rgba(206,220,236,0.9)";
        for (let j = 0; j < puffs; j++) {
          const t = j / (puffs - 1);
          const r = (2 + Math.sin(t * Math.PI) * 3.4 + ((j * 7) % 3) * 0.5) * P;
          ctx.beginPath();
          ctx.arc(X(az - span * 0.8 + t * span * 1.6), Y(el + (pass ? 1 : 0.2)) - r * 0.5, r, 0, TAU);
          ctx.fill();
        }
      }
      ctx.restore();
    }
  });

  ctx.fillStyle = "#8eb09c";
  ctx.beginPath();
  ctx.moveTo(0, Y(0) + 1);
  for (let px = 0; px <= g.width; px += 3) {
    const az = px / P - 180 - MARGIN;
    ctx.lineTo(px, Y(Math.max(0, 2.4 + ridge(az, [[2, 1.8, 0.7], [5, 1, 2.1], [9, 0.5, 0.2]]))));
  }
  ctx.lineTo(g.width, Y(0) + 1);
  ctx.fill();

  tiled(ctx, g, 42, (rand) => {
    const walls = ["#f5f2ea", "#ffffff", "#eaeef1", "#f8ead8", "#f1f4f6"];
    const awnings = ["#e4572e", "#1d9bf0", "#2a9d8f", "#f2a541"];
    let az = -180;
    while (az < 176) {
      const w = Math.min(9 + rand() * 10, 180 - az);
      const h = 7 + rand() * 10;
      ctx.fillStyle = walls[Math.floor(rand() * walls.length)];
      ctx.fillRect(X(az), Y(h), w * P, Y(-1) - Y(h));
      ctx.fillStyle = "rgba(60,80,110,0.12)";
      ctx.fillRect(X(az + w * 0.68), Y(h), w * 0.32 * P, Y(-1) - Y(h));
      ctx.fillStyle = "rgba(90,100,112,0.55)";
      ctx.fillRect(X(az) - P * 0.2, Y(h) - P * 0.35, w * P + P * 0.4, P * 0.5);
      const cols = Math.max(2, Math.floor(w / 2.6));
      for (let c = 0; c < cols; c++) {
        for (let r = 0; r < Math.floor((h - 3.5) / 3); r++) {
          ctx.fillStyle = "rgba(74,112,150,0.7)";
          ctx.fillRect(X(az + 0.9 + (c * (w - 1.4)) / cols), Y(h - 1.4 - r * 3), 1.3 * P, 1.7 * P);
        }
      }
      ctx.fillStyle = awnings[Math.floor(rand() * awnings.length)];
      ctx.fillRect(X(az + 0.6), Y(3.3), (w - 1.2) * P, P * 0.9);
      ctx.fillStyle = "rgba(40,52,68,0.55)";
      ctx.fillRect(X(az + 0.9), Y(2.3), (w - 1.8) * P, 2.6 * P);
      az += w;

      const gap = 4 + rand() * 7;
      if (az + gap < 180) {
        const tx = az + gap / 2;
        ctx.fillStyle = "#6b4f3a";
        ctx.fillRect(X(tx) - P * 0.3, Y(4), P * 0.6, 5 * P);
        for (const [dx, dy, r, color] of [
          [0, 7.5, 3.4, "#4b8f4f"],
          [-1.6, 6, 2.6, "#5fa35a"],
          [1.7, 6.3, 2.5, "#3f7f46"],
          [0.3, 9.4, 2.3, "#6cb266"],
        ]) {
          ctx.fillStyle = color;
          ctx.beginPath();
          ctx.arc(X(tx + dx), Y(dy), r * P, 0, TAU);
          ctx.fill();
        }
        ctx.fillStyle = "rgba(40,50,60,0.16)";
        ctx.beginPath();
        ctx.ellipse(X(tx + 1.5), Y(-1.8), 4 * P, 0.8 * P, 0, 0, TAU);
        ctx.fill();
      }
      az += gap;
    }
    floorGrid(ctx, g, -2, "#55606c", 0.16);
  });
}

const PAINTERS = {
  studio: { paint: paintStudio, top: "#040507", bottom: "#030304" },
  neon: { paint: paintNeon, top: "#04030c", bottom: "#020205" },
  dusk: { paint: paintDusk, top: "#121b38", bottom: "#05070f" },
  day: { paint: paintDay, top: "#3f86d2", bottom: "#9aa1a8" },
};

/**
 * Paint a scene into `canvas`. `P` is pixels per degree: higher is sharper and
 * heavier. Returns what the caller needs to place and sample it.
 */
export function paintScene(canvas, id, P = 8) {
  const entry = PAINTERS[id] || PAINTERS.studio;
  const g = sceneGeometry(P);
  canvas.width = g.width;
  canvas.height = g.height;
  const ctx = canvas.getContext("2d");
  entry.paint(ctx, g);
  return { id: PAINTERS[id] ? id : "studio", g, top: entry.top, bottom: entry.bottom };
}

/**
 * Where the painted scene sits for a view: `scale` from scene pixels to stage pixels,
 * and the scene pixel that belongs at the center of the stage.
 */
export function scenePlacement(g, view, pxPerDeg) {
  const yaw = ((((view.yaw || 0) + 180) % 360) + 360) % 360 - 180;
  return { scale: pxPerDeg / g.P, cx: g.X(yaw), cy: g.Y(view.pitch || 0) };
}
