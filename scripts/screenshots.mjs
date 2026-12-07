// Renders the README's screenshots into docs/images/, light and dark, from the
// built server and a headless browser. Each shot is the page a PopUI window
// shows, so the pictures are what a user sees and can be regenerated after a
// change to the view: `npm run build && node scripts/screenshots.mjs`.
import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const out = path.join(root, "docs", "images");
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "popui-shots-"));

const BROWSERS = [
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
];
const browser = process.env.POPUI_SHOT_BROWSER ?? BROWSERS.find((file) => fs.existsSync(file));
if (!browser) throw new Error("No Chromium-family browser found; set POPUI_SHOT_BROWSER.");

const PANEL = {
  title: "Tone",
  fields: [
    { key: "hue", type: "slider", max: 360, value: 210 },
    { key: "mode", type: "select", options: ["warm", "cool"] },
    { key: "locked", type: "toggle" },
    { key: "accent", type: "color", value: "#d97757" },
  ],
  actions: [{ label: "Apply", message: "Apply this tone." }],
};

/** name, viewport width, and how the interface comes to exist. */
const SHOTS = [
  { name: "panel", width: 400, show: { panel: PANEL } },
  { name: "microwave", width: 496, example: "microwave.tsx", state: { timer: 90, mode: "Reheat", powerLevel: "High" } },
  {
    name: "charactersheet",
    width: 624,
    example: "charactersheet.tsx",
    state: {
      name: "Mira Voss",
      level: 4,
      abilities: { strength: 8, dexterity: 14, constitution: 12, intelligence: 17, wisdom: 13, charisma: 10 },
      hairColor: "#7c3aed",
    },
  },
];

const client = new Client({ name: "screenshots", version: "0" });
await client.connect(
  new StdioClientTransport({
    command: process.execPath,
    args: [path.join(root, "dist", "server.js")],
    env: { ...process.env, POPUI_HOME: path.join(scratch, "home"), POPUI_BROWSER: "none" },
  }),
);
const call = async (name, args) => {
  const result = await client.callTool({ name, arguments: args });
  const text = result.content[0].text;
  if (result.isError) throw new Error(text);
  return text;
};

const chrome = spawn(browser, [
  "--headless=new",
  "--no-first-run",
  "--remote-debugging-port=0",
  `--user-data-dir=${path.join(scratch, "profile")}`,
  "about:blank",
]);
const portFile = path.join(scratch, "profile", "DevToolsActivePort");
for (let i = 0; i < 100 && !fs.existsSync(portFile); i++) await sleep(100);
const port = fs.readFileSync(portFile, "utf8").split("\n")[0];
const [target] = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
const socket = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((resolve) => socket.addEventListener("open", resolve, { once: true }));
let nextId = 0;
const pending = new Map();
socket.addEventListener("message", (event) => {
  const message = JSON.parse(event.data);
  pending.get(message.id)?.(message);
  pending.delete(message.id);
});
const cdp = (method, params = {}) =>
  new Promise((resolve, reject) => {
    const id = ++nextId;
    pending.set(id, (message) => (message.error ? reject(new Error(message.error.message)) : resolve(message.result)));
    socket.send(JSON.stringify({ id, method, params }));
  });
const evaluate = async (expression) => (await cdp("Runtime.evaluate", { expression, returnByValue: true })).result.value;

fs.mkdirSync(out, { recursive: true });
try {
  for (const shot of SHOTS) {
    if (shot.example) {
      await call("popui_save", { name: shot.name, tsx: fs.readFileSync(path.join(root, "examples", shot.example), "utf8") });
    }
    const shown = await call("popui_show", { name: shot.name, ...shot.show });
    const url = /http:\/\/127\.0\.0\.1:\d+\/[0-9a-f]{32}\/i\/[\w-]+/.exec(shown)[0];

    for (const scheme of ["light", "dark"]) {
      await cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: scheme }] });
      await cdp("Emulation.setDeviceMetricsOverride", { width: shot.width, height: 600, deviceScaleFactor: 2, mobile: false });
      await cdp("Page.navigate", { url });
      // The page grows its frame to the interface; wait until the height settles.
      let height = 0;
      for (let same = 0, i = 0; same < 4 && i < 80; i++) {
        await sleep(150);
        const now = await evaluate("document.getElementById('view')?.offsetHeight ?? 0");
        same = now === height && now > 120 ? same + 1 : 0;
        height = now;
      }
      if (shot.state && scheme === "light") {
        await call("popui_set", { name: shot.name, patch: shot.state });
        await sleep(900);
        height = await evaluate("document.getElementById('view').offsetHeight");
      }
      // The frame plus the page's own padding, without the status line under it.
      await evaluate("document.documentElement.style.overflow = 'hidden'");
      await cdp("Emulation.setDeviceMetricsOverride", { width: shot.width, height: height + 32, deviceScaleFactor: 2, mobile: false });
      await sleep(300);
      const { data } = await cdp("Page.captureScreenshot", { format: "png" });
      const file = path.join(out, `${shot.name}-${scheme}.png`);
      fs.writeFileSync(file, Buffer.from(data, "base64"));
      console.log(`${path.relative(root, file)}  ${shot.width}x${height + 32}`);
    }
  }
} finally {
  socket.close();
  chrome.kill();
  await client.close();
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
