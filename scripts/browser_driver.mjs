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

export async function launch({ width = 390, height = 844, scale = 2, cameraClip = "", chrome = findChrome() } = {}) {
  if (!chrome) throw new Error("Chrome was not found. Set CHROME_BIN to its path.");
  const profile = await mkdtemp(path.join(os.tmpdir(), "xray-chrome-"));
  const args = [
    "--headless=new",
    "--remote-debugging-port=0",
    `--user-data-dir=${profile}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--no-sandbox",
    "--disable-dev-shm-usage",
    "--hide-scrollbars",
    "--mute-audio",
    "--use-fake-ui-for-media-stream",
    "--use-fake-device-for-media-stream",
    `--window-size=${width},${height}`,
    "about:blank",
  ];
  if (cameraClip) args.splice(-1, 0, `--use-file-for-fake-video-capture=${cameraClip}`);
  const child = spawn(chrome, args, { stdio: "ignore" });

  const portFile = path.join(profile, "DevToolsActivePort");
  let endpoint = "";
  for (let i = 0; i < 100 && !endpoint; i++) {
    await sleep(100);
    try {
      const [port, wsPath] = (await readFile(portFile, "utf8")).trim().split("\n");
      if (port && wsPath) endpoint = `ws://127.0.0.1:${port}${wsPath}`;
    } catch (_) {}
  }
  if (!endpoint) {
    child.kill("SIGKILL");
    throw new Error("Chrome did not start.");
  }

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
