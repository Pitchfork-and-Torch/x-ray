/**
 * A small driver for headless Chrome, with no dependencies. It speaks the
 * DevTools protocol over the WebSocket built into Node 22.
 *
 * Used by scripts/test_browser.mjs to open the app the way a phone would:
 * a 390 x 844 touch screen with a stand-in camera.
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { inflateSync } from "node:zlib";

const CANDIDATES = [
  process.env.CHROME_BIN,
  "/usr/local/bin/google-chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/google-chrome-stable",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
];

export function findChrome() {
  return CANDIDATES.find((p) => p && existsSync(p)) || "";
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const START_WAIT_MS = 30000;
const START_TRIES = 3;

/**
 * Write a short clip for Chrome's stand-in camera: a bright, grainy, pale
 * surface with a soft glare, like a concrete path in full sun. Y4M is plain
 * bytes, so no encoder is needed.
 */
export async function writeDaylightClip(file, { width = 640, height = 480, frames = 6, level = 214 } = {}) {
  const header = Buffer.from(`YUV4MPEG2 W${width} H${height} F15:1 Ip A1:1 C420jpeg\n`);
  const chunks = [header];
  let seed = 7;
  const rand = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff;
  };
  for (let f = 0; f < frames; f++) {
    const y = Buffer.alloc(width * height);
    for (let row = 0; row < height; row++) {
      for (let col = 0; col < width; col++) {
        const glare = 26 * Math.exp(-(((col - width * 0.62) / (width * 0.4)) ** 2) - ((row - height * 0.3) / (height * 0.45)) ** 2);
        const seam = row % 120 < 2 || col % 160 < 2 ? -38 : 0;
        const grain = (rand() - 0.5) * 22;
        y[row * width + col] = Math.max(16, Math.min(240, level + glare + seam + grain + f));
      }
    }
    const chroma = Buffer.alloc((width / 2) * (height / 2), 128);
    chunks.push(Buffer.from("FRAME\n"), y, Buffer.from(chroma.map((v, i) => (i % 2 ? 127 : 126))), chroma);
  }
  await writeFile(file, Buffer.concat(chunks));
  return file;
}

/** Decode a PNG screenshot into brightness values (0 to 255), one per pixel. */
export function pngLuma(png) {
  let at = 8;
  let width = 0;
  let height = 0;
  let channels = 0;
  const data = [];
  while (at < png.length) {
    const size = png.readUInt32BE(at);
    const type = png.toString("latin1", at + 4, at + 8);
    const body = png.subarray(at + 8, at + 8 + size);
    if (type === "IHDR") {
      width = body.readUInt32BE(0);
      height = body.readUInt32BE(4);
      const kind = body[9];
      if (body[8] !== 8 || (kind !== 2 && kind !== 6) || body[12] !== 0) throw new Error("Unexpected screenshot format.");
      channels = kind === 6 ? 4 : 3;
    } else if (type === "IDAT") {
      data.push(body);
    }
    at += size + 12;
  }
  const raw = inflateSync(Buffer.concat(data));
  const stride = width * channels;
  const luma = new Uint8Array(width * height);
  let prev = new Uint8Array(stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const line = Uint8Array.from(raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)));
    for (let i = 0; i < stride; i++) {
      const a = i >= channels ? line[i - channels] : 0;
      const b = prev[i];
      const c = i >= channels ? prev[i - channels] : 0;
      let add = 0;
      if (filter === 1) add = a;
      else if (filter === 2) add = b;
      else if (filter === 3) add = (a + b) >> 1;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        add = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      line[i] = (line[i] + add) & 255;
    }
    for (let x = 0; x < width; x++) {
      const i = x * channels;
      luma[y * width + x] = Math.round(0.2126 * line[i] + 0.7152 * line[i + 1] + 0.0722 * line[i + 2]);
    }
    prev = line;
  }
  return { width, height, luma };
}

export async function launch({ width = 390, height = 844, scale = 2, cameraClip = "", chrome = findChrome() } = {}) {
  if (!chrome) throw new Error("Chrome was not found. Set CHROME_BIN to its path.");
  const flags = [
    "--headless=new",
    "--remote-debugging-port=0",
    "--no-first-run",
    "--no-default-browser-check",
    "--no-sandbox",
    "--disable-dev-shm-usage",
    "--hide-scrollbars",
    "--mute-audio",
    "--use-fake-ui-for-media-stream",
    "--use-fake-device-for-media-stream",
    `--window-size=${width},${height}`,
  ];
  if (cameraClip) flags.push(`--use-file-for-fake-video-capture=${cameraClip}`);

  /** Start Chrome and wait for it to say where it is listening. Returns null if it does not. */
  async function start() {
    const dir = await mkdtemp(path.join(os.tmpdir(), "xray-chrome-"));
    const proc = spawn(chrome, [...flags, `--user-data-dir=${dir}`, "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
    let gone = false;
    let said = "";
    proc.once("exit", () => (gone = true));
    proc.once("error", () => (gone = true));
    proc.stderr.on("data", (chunk) => (said = (said + chunk).slice(-600)));
    const portFile = path.join(dir, "DevToolsActivePort");
    const end = Date.now() + START_WAIT_MS;
    while (!gone && Date.now() < end) {
      await sleep(100);
      try {
        const [port, wsPath] = (await readFile(portFile, "utf8")).trim().split("\n");
        if (port && wsPath) return { proc, dir, endpoint: `ws://127.0.0.1:${port}${wsPath}` };
      } catch (_) {}
    }
    proc.kill("SIGKILL");
    await rm(dir, { recursive: true, force: true }).catch(() => {});
    return { failed: gone ? `it exited: ${said.trim().split("\n").pop() || "no message"}` : `no answer in ${START_WAIT_MS / 1000} seconds` };
  }

  // A busy machine can take a long while over Chrome's first start, or lose it outright. Try again before giving up.
  let started = null;
  const why = [];
  for (let attempt = 0; attempt < START_TRIES && !(started && started.endpoint); attempt++) {
    started = await start();
    if (started.failed) why.push(started.failed);
  }
  if (!started.endpoint) throw new Error(`Chrome did not start (${why.join("; ")}).`);
  const { proc: child, dir: profile, endpoint } = started;

  const ws = new WebSocket(endpoint);
  await new Promise((resolve, reject) => {
    ws.addEventListener("open", resolve, { once: true });
    ws.addEventListener("error", () => reject(new Error("Could not connect to Chrome.")), { once: true });
  });

  let nextId = 1;
  const waiting = new Map();
  const listeners = new Set();
  ws.addEventListener("message", (event) => {
    const msg = JSON.parse(event.data);
    if (msg.id && waiting.has(msg.id)) {
      const { resolve, reject } = waiting.get(msg.id);
      waiting.delete(msg.id);
      if (msg.error) reject(new Error(msg.error.message));
      else resolve(msg.result);
    } else if (msg.method) {
      for (const fn of listeners) fn(msg);
    }
  });
  const send = (method, params = {}, sessionId) =>
    new Promise((resolve, reject) => {
      const id = nextId++;
      waiting.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });

  async function newPage({ intercept = {} } = {}) {
    const { targetId } = await send("Target.createTarget", { url: "about:blank" });
    const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
    const cmd = (method, params) => send(method, params, sessionId);
    const problems = [];
    const requests = [];

    listeners.add((msg) => {
      if (msg.sessionId !== sessionId) return;
      const p = msg.params;
      if (msg.method === "Runtime.consoleAPICalled" && (p.type === "error" || p.type === "warning" || p.type === "assert")) {
        problems.push(`console.${p.type}: ${p.args.map((a) => a.value ?? a.description ?? "").join(" ")}`);
      } else if (msg.method === "Runtime.exceptionThrown") {
        const d = p.exceptionDetails;
        problems.push(`uncaught: ${(d.exception && d.exception.description) || d.text}`);
      } else if (msg.method === "Log.entryAdded" && (p.entry.level === "error" || p.entry.level === "warning")) {
        problems.push(`${p.entry.source} ${p.entry.level}: ${p.entry.text} ${p.entry.url || ""}`.trim());
      } else if (msg.method === "Network.requestWillBeSent") {
        requests.push(p.request.url);
      } else if (msg.method === "Fetch.requestPaused") {
        const url = p.request.url;
        const key = Object.keys(intercept).find((prefix) => url.startsWith(prefix));
        const reply = key ? intercept[key](url) : null;
        if (!reply) {
          cmd("Fetch.continueRequest", { requestId: p.requestId }).catch(() => {});
          return;
        }
        cmd("Fetch.fulfillRequest", {
          requestId: p.requestId,
          responseCode: reply.status || 200,
          responseHeaders: [
            { name: "Content-Type", value: reply.type || "text/plain" },
            { name: "Access-Control-Allow-Origin", value: "*" },
          ],
          body: Buffer.from(reply.body || "").toString("base64"),
        }).catch(() => {});
      }
    });

    await cmd("Page.enable");
    await cmd("Runtime.enable");
    await cmd("Log.enable");
    await cmd("Network.enable");
    await cmd("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: scale, mobile: true });
    await cmd("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
    const patterns = Object.keys(intercept).map((prefix) => ({ urlPattern: prefix + "*" }));
    if (patterns.length) await cmd("Fetch.enable", { patterns });

    const evaluate = async (expression) => {
      const out = await cmd("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true, userGesture: true });
      if (out.exceptionDetails) {
        throw new Error((out.exceptionDetails.exception && out.exceptionDetails.exception.description) || out.exceptionDetails.text);
      }
      return out.result.value;
    };

    const waitFor = async (expression, { timeout = 8000, label = expression } = {}) => {
      const end = Date.now() + timeout;
      for (;;) {
        let value;
        try {
          value = await evaluate(expression);
        } catch (_) {
          value = false;
        }
        if (value) return value;
        if (Date.now() > end) throw new Error(`Timed out waiting for: ${label}`);
        await sleep(80);
      }
    };

    return {
      problems,
      requests,
      cmd,
      evaluate,
      waitFor,
      sleep,
      async goto(url) {
        await cmd("Page.navigate", { url });
        await waitFor("document.readyState === 'complete'", { label: `load ${url}` });
      },
      click: (selector) =>
        evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) throw new Error("no element " + ${JSON.stringify(selector)}); el.click(); return true; })()`),
      async tap(x, y) {
        await cmd("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
        await cmd("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      },
      async swipe(x, y0, y1, steps = 8) {
        await cmd("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y: y0 }] });
        for (let i = 1; i <= steps; i++) {
          await cmd("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y: y0 + ((y1 - y0) * i) / steps }] });
          await sleep(16);
        }
        await cmd("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      },
      /** Brightness of every pixel inside an element, as drawn on screen right now. */
      async lumaOf(selector) {
        const box = await evaluate(
          `(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.left, y: r.top, width: r.width, height: r.height }; })()`,
        );
        if (!box || box.width < 2 || box.height < 2) throw new Error(`nothing drawn for ${selector}`);
        const { data } = await cmd("Page.captureScreenshot", { format: "png", clip: { ...box, scale: 1 } });
        return pngLuma(Buffer.from(data, "base64"));
      },
      async screenshot(file) {
        const { data } = await cmd("Page.captureScreenshot", { format: "png" });
        await writeFile(file, Buffer.from(data, "base64"));
        return file;
      },
      close: () => send("Target.closeTarget", { targetId }).catch(() => {}),
    };
  }

  return {
    newPage,
    async close() {
      try {
        await send("Browser.close");
      } catch (_) {}
      try {
        ws.close();
      } catch (_) {}
      child.kill("SIGKILL");
      await sleep(150);
      await rm(profile, { recursive: true, force: true }).catch(() => {});
    },
  };
}
