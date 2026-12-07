import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { buildId, compile } from "./compile.ts";

/** One interface: the component the model wrote and the state it shares with the user. */
export interface Entry {
  name: string;
  source: string;
  /** Compiled CommonJS function body. */
  code: string;
  /** Content hash of `source`. */
  build: string;
  /** `undefined` until the model sets a state or a view reports the component's initial one. */
  state: unknown;
  /** Increases on every change to `state` or `source`. */
  revision: number;
  /** Who made the last change: `"model"` or a view's instance id. */
  writer: string;
  /** The last render error a view reported, cleared by the next successful render. */
  error: string | null;
}

export const MODEL = "model";

/** A view counts as open while it has synced within this window (a sync holds for 25 s). */
const VIEW_TTL_MS = 45_000;

export function defaultHome(): string {
  return process.env.POPUI_HOME || path.join(os.homedir(), ".popui");
}

/**
 * Reduces a name to a file-safe slug. Names become file names, so anything
 * that could leave the interfaces directory is removed here, once.
 */
export function slug(name: string): string {
  return name
    .trim()
    .replace(/[^A-Za-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
}

type Waiter = () => void;

export class Store {
  readonly dir: string;
  /**
   * Set once a view inside the host has called popui_sync: proof that the host
   * draws views. It lives here, not in a server instance, because the transport
   * may build a new server for every request.
   */
  hostViewSeen = false;
  private entries = new Map<string, Entry>();
  private waiters = new Map<string, Set<Waiter>>();
  private views = new Map<string, Map<string, number>>();
  private messages = new Map<string, string[]>();
  private messageWaiters = new Map<string, Set<Waiter>>();
  private renders = new Map<string, { build: string; error: string | null }>();
  private renderWaiters = new Map<string, Set<Waiter>>();

  constructor(home: string = defaultHome()) {
    this.dir = path.join(home, "interfaces");
    fs.mkdirSync(this.dir, { recursive: true });
  }

  list(): string[] {
    const names = new Set(this.entries.keys());
    for (const file of fs.readdirSync(this.dir)) {
      if (file.endsWith(".tsx")) names.add(file.slice(0, -4));
    }
    return [...names].sort();
  }

  /** Returns the entry, loading and compiling it from disk on first use. */
  get(name: string): Entry | undefined {
    const cached = this.entries.get(name);
    if (cached) return cached;

    let source: string;
    try {
      source = fs.readFileSync(this.sourcePath(name), "utf8");
    } catch {
      return undefined;
    }
    const compiled = compile(source);
    if (!compiled.ok) return undefined;

    let saved: { state?: unknown; revision?: number } = {};
    try {
      saved = JSON.parse(fs.readFileSync(this.statePath(name), "utf8"));
    } catch {
      // No saved state: the component's own initial state applies.
    }
    const entry: Entry = {
      name,
      source,
      code: compiled.code,
      build: compiled.build,
      state: saved.state,
      revision: saved.revision ?? 1,
      writer: MODEL,
      error: null,
    };
    this.entries.set(name, entry);
    return entry;
  }

  /**
   * Stores a compiled component. A changed source discards the saved state,
   * because the new component may not accept the old state's shape.
   */
  put(name: string, source: string, code: string, options: { keepState?: boolean } = {}): Entry {
    const previous = this.get(name);
    const build = buildId(source);
    if (previous && previous.build === build) return previous;

    const entry: Entry = {
      name,
      source,
      code,
      build,
      state: options.keepState ? previous?.state : undefined,
      revision: (previous?.revision ?? 0) + 1,
      writer: MODEL,
      error: null,
    };
    this.entries.set(name, entry);
    fs.writeFileSync(this.sourcePath(name), source);
    this.saveState(entry);
    this.wake(name);
    return entry;
  }

  setState(name: string, state: unknown, writer: string): Entry | undefined {
    const entry = this.get(name);
    if (!entry) return undefined;
    entry.state = state;
    entry.revision += 1;
    entry.writer = writer;
    this.saveState(entry);
    this.wake(name);
    return entry;
  }

  /** Deletes a saved interface and its state. Reports whether there was one. */
  remove(name: string): boolean {
    if (!this.get(name)) return false;
    this.entries.delete(name);
    fs.rmSync(this.sourcePath(name), { force: true });
    fs.rmSync(this.statePath(name), { force: true });
    this.wake(name);
    return true;
  }

  /** Records that a view rendered a build, with the error if it failed. */
  recordRender(name: string, build: string, error: string | null): void {
    this.renders.set(name, { build, error });
    for (const waiter of [...(this.renderWaiters.get(name) ?? [])]) waiter();
  }

  /** Resolves with a view's verdict on `build`, or `undefined` if none arrives in time. */
  waitRender(name: string, build: string, timeoutMs: number): Promise<{ error: string | null } | undefined> {
    const verdict = () => {
      const seen = this.renders.get(name);
      return seen?.build === build ? { error: seen.error } : undefined;
    };
    if (verdict()) return Promise.resolve(verdict());
    return new Promise((resolve) => {
      let waiters = this.renderWaiters.get(name);
      if (!waiters) this.renderWaiters.set(name, (waiters = new Set()));
      const set = waiters;
      const check = () => {
        if (verdict()) done();
      };
      const done = () => {
        clearTimeout(timer);
        set.delete(check);
        resolve(verdict());
      };
      const timer = setTimeout(done, timeoutMs);
      set.add(check);
    });
  }

  setError(name: string, error: string | null): void {
    const entry = this.get(name);
    if (entry) entry.error = error;
  }

  /** Records that a view instance is alive. */
  touch(name: string, instance: string): void {
    let seen = this.views.get(name);
    if (!seen) this.views.set(name, (seen = new Map()));
    seen.set(instance, Date.now());
  }

  /** The number of views that synced recently enough to be on screen. */
  openViews(name: string): number {
    const seen = this.views.get(name);
    if (!seen) return 0;
    const cutoff = Date.now() - VIEW_TTL_MS;
    for (const [instance, at] of seen) {
      if (at < cutoff) seen.delete(instance);
    }
    return seen.size;
  }

  /**
   * Resolves once the entry differs from what the caller holds, or after
   * `timeoutMs`. Views hold one of these open, which is how a `set` from the
   * model reaches a view that is already on screen: MCP Apps gives a server no
   * way to call a view, only a view a way to call the server.
   */
  wait(
    name: string,
    known: { build?: string; revision?: number },
    timeoutMs: number,
  ): Promise<Entry | undefined> {
    const entry = this.get(name);
    if (!entry || entry.build !== known.build || entry.revision !== known.revision) {
      return Promise.resolve(entry);
    }
    return new Promise((resolve) => {
      let waiters = this.waiters.get(name);
      if (!waiters) this.waiters.set(name, (waiters = new Set()));
      const set = waiters;
      const done = () => {
        clearTimeout(timer);
        set.delete(done);
        resolve(this.get(name));
      };
      const timer = setTimeout(done, timeoutMs);
      timer.unref?.();
      set.add(done);
    });
  }

  /**
   * Queues a message a pop-out window's interface sent. A window has no chat
   * to post into, so the session collects these with takeMessages.
   */
  postMessage(name: string, text: string): void {
    let queue = this.messages.get(name);
    if (!queue) this.messages.set(name, (queue = []));
    queue.push(text);
    for (const waiter of [...(this.messageWaiters.get(name) ?? [])]) waiter();
  }

  /**
   * Hands a message to a session that is waiting for one, and reports whether
   * one was. Nothing is queued: an inline view falls back to the host's chat.
   */
  deliver(name: string, text: string): boolean {
    if (!this.messageWaiters.get(name)?.size) return false;
    this.postMessage(name, text);
    return true;
  }

  /** Removes and returns the queued messages, waiting up to `timeoutMs` for the first. */
  takeMessages(name: string, timeoutMs = 0): Promise<string[]> {
    const take = () => this.messages.get(name)?.splice(0) ?? [];
    if (timeoutMs <= 0 || this.messages.get(name)?.length) return Promise.resolve(take());
    return new Promise((resolve) => {
      let waiters = this.messageWaiters.get(name);
      if (!waiters) this.messageWaiters.set(name, (waiters = new Set()));
      const set = waiters;
      const done = () => {
        clearTimeout(timer);
        set.delete(done);
        resolve(take());
      };
      const timer = setTimeout(done, timeoutMs);
      set.add(done);
    });
  }

  private wake(name: string): void {
    for (const waiter of [...(this.waiters.get(name) ?? [])]) waiter();
  }

  private saveState(entry: Entry): void {
    fs.writeFileSync(
      this.statePath(entry.name),
      JSON.stringify({ state: entry.state, revision: entry.revision }),
    );
  }

  private sourcePath(name: string): string {
    return path.join(this.dir, `${name}.tsx`);
  }

  private statePath(name: string): string {
    return path.join(this.dir, `${name}.state.json`);
  }
}
