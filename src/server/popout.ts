import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import * as fs from "node:fs";
import * as http from "node:http";
import * as os from "node:os";
import * as path from "node:path";
import type { AddressInfo } from "node:net";
import { Store, slug } from "./store.ts";
import { sync, type SyncArgs } from "./sync.ts";

// The policy the MCP Apps specification prescribes for a view that declares
// no domains, so a component behaves the same in a window as in a host.
const VIEW_CSP =
  "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; " +
  "img-src 'self' data:; media-src 'self' data:; connect-src 'none'";

const WAIT_HOLD_MS = 25_000;
const CHECK_TIMEOUT_MS = 10_000;

export interface PopoutOptions {
  store: Store;
  viewHtml: string;
  /** The page that frames the view and relays its calls (dist/popout.html). */
  hostHtml: string;
  /** Opens a URL for the user. Replaced in tests. */
  open?: (url: string) => void;
}

/**
 * Shows an interface in a browser window, for a host that cannot render MCP
 * Apps. The window is a small host of its own: it frames the same view and
 * answers the view's calls from the store.
 *
 * It listens on the loopback address only, starts on first use, and puts a
 * random token in every path, so another page on the machine cannot read or
 * drive an interface without having been given the address.
 */
export class Popout {
  private token = randomBytes(16).toString("hex");
  private server: http.Server | undefined;
  private port = 0;
  /** The open windows of each interface, as the event streams their pages hold. */
  private windows = new Map<string, Set<http.ServerResponse>>();
  private readonly options: PopoutOptions;

  constructor(options: PopoutOptions) {
    this.options = options;
  }

  /**
   * Opens the window and returns its address, so the user has it if the launch
   * fails. An interface whose window is open keeps that window: its view takes
   * a new component or state through sync.
   */
  async show(name: string): Promise<string> {
    const url = await this.url(name);
    if (!this.isOpen(name)) (this.options.open ?? openInBrowser)(url);
    return url;
  }

  isOpen(name: string): boolean {
    return (this.windows.get(name)?.size ?? 0) > 0;
  }

  /** Asks every window of an interface to close, and reports whether any was open. */
  closeWindow(name: string): boolean {
    const open = this.windows.get(name);
    if (!open?.size) return false;
    for (const res of open) res.write("event: close\ndata: {}\n\n");
    return true;
  }

  async url(name: string): Promise<string> {
    if (!this.server) await this.listen();
    return `http://127.0.0.1:${this.port}/${this.token}/i/${encodeURIComponent(name)}`;
  }

  /**
   * Renders an interface once in a headless browser and reports the view's
   * verdict: `null` for a clean render, the error text for a failed one, and
   * `undefined` when no browser could be run. The component runs in the same
   * sandboxed frame a user's window gives it, never in this process.
   */
  async check(name: string, build: string): Promise<string | null | undefined> {
    const browser = appBrowser();
    if (!browser) return undefined;
    const url = `${await this.url(name)}?check=1`;
    // A profile of its own, so the check never opens a tab in the user's browser.
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), "popui-check-"));
    const child = spawn(
      browser,
      ["--headless=new", "--no-first-run", "--disable-gpu", `--user-data-dir=${profile}`, url],
      { stdio: "ignore" },
    );
    child.on("error", () => {});
    try {
      return (await this.options.store.waitRender(name, build, CHECK_TIMEOUT_MS))?.error;
    } finally {
      child.kill();
      child.once("exit", () => fs.rm(profile, { recursive: true, force: true }, () => {}));
    }
  }

  close(): void {
    this.server?.closeAllConnections();
    this.server?.close();
    this.server = undefined;
  }

  private listen(): Promise<void> {
    return new Promise((resolve, reject) => {
      const server = http.createServer((req, res) => {
        this.handle(req, res).catch((error) => {
          res.writeHead(500, { "content-type": "text/plain" }).end(String(error?.message ?? error));
        });
      });
      // The address is kept across restarts, so a window left open by a
      // session that reloaded finds its server again. A port another session
      // holds is left to it, and this one takes a fresh address.
      const saved = this.readAddress();
      const ready = () => {
        this.port = (server.address() as AddressInfo).port;
        this.server = server;
        this.writeAddress();
        // The window must not keep the server process alive after the host closes it.
        server.unref();
        resolve();
      };
      server.once("error", (error: NodeJS.ErrnoException) => {
        if (!saved || error.code !== "EADDRINUSE") return reject(error);
        this.token = randomBytes(16).toString("hex");
        server.once("error", reject);
        server.listen(0, "127.0.0.1", ready);
      });
      if (saved) this.token = saved.token;
      server.listen(saved?.port ?? 0, "127.0.0.1", ready);
    });
  }

  private get addressFile(): string {
    return path.join(path.dirname(this.options.store.dir), "window.json");
  }

  private readAddress(): { port: number; token: string } | undefined {
    try {
      const saved = JSON.parse(fs.readFileSync(this.addressFile, "utf8"));
      if (Number.isInteger(saved.port) && /^[0-9a-f]{32}$/.test(saved.token)) return saved;
    } catch {
      // No saved address: any free port will do.
    }
    return undefined;
  }

  private writeAddress(): void {
    try {
      fs.writeFileSync(this.addressFile, JSON.stringify({ port: this.port, token: this.token }), {
        mode: 0o600,
      });
    } catch {
      // Without it a restart takes a new address, and open windows close themselves.
    }
  }

  private async handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    // A page on another site can make a browser send requests here under a
    // name it controls (DNS rebinding); only the loopback address is served.
    if (req.headers.host !== `127.0.0.1:${this.port}`) {
      res.writeHead(403).end();
      return;
    }
    const [, token, route, rest] = (req.url ?? "").split("?")[0]!.split("/");
    if (token !== this.token) {
      res.writeHead(404).end();
      return;
    }
    const { store } = this.options;

    if (req.method === "GET" && route === "i" && rest) {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
      res.end(this.options.hostHtml);
    } else if (req.method === "GET" && route === "view") {
      res.writeHead(200, {
        "content-type": "text/html; charset=utf-8",
        "content-security-policy": VIEW_CSP,
      });
      res.end(this.options.viewHtml);
    } else if (req.method === "POST" && route === "sync") {
      const reply = await sync(store, (await readJson(req)) as SyncArgs);
      if (!reply) res.writeHead(404).end();
      else json(res, reply);
    } else if (req.method === "GET" && route === "events" && rest) {
      // Held open for the life of the window: it is how the server knows the
      // window exists, and how it tells the page to close.
      const name = slug(decodeURIComponent(rest));
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store" });
      res.write(": open\n\n");
      let open = this.windows.get(name);
      if (!open) this.windows.set(name, (open = new Set()));
      open.add(res);
      const set = open;
      req.on("close", () => set.delete(res));
    } else if (req.method === "GET" && route === "wait" && rest) {
      // Held open until a button is pressed; the `wait` command calls it in a loop.
      const name = slug(decodeURIComponent(rest));
      const messages = await store.takeMessages(name, WAIT_HOLD_MS);
      const entry = store.get(name);
      json(res, { messages, revision: entry?.revision, state: entry?.state });
    } else if (req.method === "POST" && route === "message") {
      const body = (await readJson(req)) as { name?: string; text?: string };
      store.postMessage(slug(String(body.name ?? "")), String(body.text ?? ""));
      json(res, {});
    } else {
      res.writeHead(404).end();
    }
  }
}

function json(res: http.ServerResponse, value: unknown): void {
  res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(value));
}

async function readJson(req: http.IncomingMessage): Promise<unknown> {
  let body = "";
  for await (const chunk of req) {
    body += chunk;
    if (body.length > 4 * 1024 * 1024) throw new Error("request too large");
  }
  return JSON.parse(body || "{}");
}

/** Browsers that can show a page in a window with no tabs or address bar (`--app`). */
const APP_BROWSERS: Record<string, string[]> = {
  darwin: [
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
    "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
  ],
  win32: [
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  ],
  linux: ["/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/microsoft-edge"],
};

/**
 * Opens the window. A panel is a small tool beside the session, not a page, so
 * a browser that can show it without tabs or an address bar is preferred; the
 * page then fits the window to the interface. Any other machine gets a tab.
 */
/** The first installed browser that has an `--app` and a headless mode. */
function appBrowser(): string | undefined {
  if (process.env.POPUI_BROWSER === "none") return undefined;
  return (APP_BROWSERS[process.platform] ?? []).find((file) => fs.existsSync(file));
}

function openInBrowser(url: string): void {
  // POPUI_BROWSER=none leaves opening to the user, for a machine with no desktop.
  if (process.env.POPUI_BROWSER === "none") return;
  const app = process.env.POPUI_BROWSER !== "default" && appBrowser();
  const [command, args] = app
    ? [app, [`--app=${url}`, "--window-size=440,520"]]
    : process.platform === "darwin"
      ? ["open", [url]]
      : process.platform === "win32"
        ? ["cmd", ["/c", "start", "", url]]
        : ["xdg-open", [url]];
  try {
    const child = spawn(command as string, args as string[], { stdio: "ignore", detached: true });
    child.on("error", () => {});
    child.unref();
  } catch {
    // The address is in the tool result, so the user can open it by hand.
  }
}

/**
 * The `wait` command: blocks until a button is pressed in the window at `url`,
 * prints one line of JSON (`messages`, `revision`, `state`) and returns 0. A
 * session runs it as a background command, so the press wakes the session
 * without a tool call held open. Returns 4 on timeout and 1 if the server is gone.
 */
export async function waitForButton(url: string, timeoutS = 1800): Promise<number> {
  const waitUrl = url.replace(/\/i\/([^/]+)$/, "/wait/$1");
  if (waitUrl === url) {
    console.error("usage: popui wait <window address> [timeout seconds]");
    return 2;
  }
  const deadline = Date.now() + timeoutS * 1000;
  while (Date.now() < deadline) {
    let reply: { messages?: string[] };
    try {
      const response = await fetch(waitUrl);
      if (!response.ok) throw new Error(`status ${response.status}`);
      reply = (await response.json()) as { messages?: string[] };
    } catch (error) {
      console.error(`PopUI is not answering at that address (${(error as Error).message}).`);
      return 1;
    }
    if (reply.messages?.length) {
      console.log(JSON.stringify(reply));
      return 0;
    }
  }
  console.error("No button was pressed.");
  return 4;
}
