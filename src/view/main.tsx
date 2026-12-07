import {
  App,
  applyDocumentTheme,
  applyHostFonts,
  applyHostStyleVariables,
  type McpUiHostContext,
} from "@modelcontextprotocol/ext-apps";
import React from "react";
import { createRoot } from "react-dom/client";
import * as Lucide from "lucide-react";
import "@tailwindcss/browser";
import { createPanel } from "./panel";

declare const POPUI_VERSION: string;

/** What the server sends about an interface. `code` is present when this view lacks the build. */
interface Payload {
  name: string;
  build: string;
  revision: number;
  writer: string;
  hasState: boolean;
  state?: unknown;
  code?: string;
  /** In reply to a message: whether a waiting session took it. */
  delivered?: boolean;
}

// Long enough that dragging a slider sends a few states, not one per pause.
const PUSH_DELAY_MS = 400;
/** Above this many characters of JSON, the model is sent the changed keys instead of the state. */
const CONTEXT_FULL_STATE_MAX = 1200;
const MAX_SYNC_FAILURES = 5;

const instance =
  globalThis.crypto?.randomUUID?.() ?? `view-${Math.random().toString(36).slice(2)}`;

const app = new App({ name: "PopUI", version: POPUI_VERSION });
const root = createRoot(document.getElementById("popui-root")!);

// ---------------------------------------------------------------------------
// Shared state: one JSON value per interface, held outside React so the sync
// loop and the component both reach it.
// ---------------------------------------------------------------------------

let name: string | undefined;
let build: string | undefined;
let revision = 0;
let hasState = false;
let state: unknown;
/** The state as the model last knew it: what it supplied, or what the server held at load. */
let baseline: unknown;
const listeners = new Set<() => void>();

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
const emit = () => listeners.forEach((listener) => listener());

function useSharedState<T>(initial: T | (() => T)): [T, (next: T | ((prev: T) => T)) => void] {
  if (!hasState) {
    // First render with nothing from the server: the component's initial
    // state becomes the shared one, and the model learns it from the push.
    state = typeof initial === "function" ? (initial as () => T)() : initial;
    hasState = true;
    schedulePush();
  }
  const value = React.useSyncExternalStore(subscribe, () => state) as T;
  const set = React.useCallback((next: T | ((prev: T) => T)) => {
    state = typeof next === "function" ? (next as (prev: T) => T)(state as T) : next;
    emit();
    schedulePush();
  }, []);
  return [value, set];
}

/**
 * Sends a button's message, after the state it refers to has been delivered.
 * A session waiting in popui_wait receives it directly. Otherwise it goes to
 * the chat as the user, where some hosts hold it for the user to send.
 */
async function sendMessage(text: string): Promise<void> {
  await flush();
  try {
    if ((await sync({ message: String(text) }))?.delivered) return;
  } catch (err) {
    console.warn("[popui] message not delivered to the server", err);
  }
  await app.sendMessage({ role: "user", content: [{ type: "text", text: String(text) }] });
}

const modules: Record<string, unknown> = {
  react: React,
  "lucide-react": Lucide,
  popui: { useSharedState, sendMessage, Panel: createPanel(useSharedState, sendMessage) },
};

// ---------------------------------------------------------------------------
// Sync with the server
// ---------------------------------------------------------------------------

let canSync = false;
let dirty = false;
let pendingError: string | null | undefined;
let pushTimer: ReturnType<typeof setTimeout> | undefined;
let flushing: Promise<void> = Promise.resolve();

async function sync(extra: Record<string, unknown>): Promise<Payload | undefined> {
  if (!canSync || !name) return undefined;
  const result = await app.callServerTool({
    name: "popui_sync",
    arguments: { name, instance, build, revision, ...extra },
  });
  if (result.isError) throw new Error(textOf(result.content) || "sync failed");
  return result.structuredContent as Payload | undefined;
}

function schedulePush(): void {
  dirty = true;
  clearTimeout(pushTimer);
  pushTimer = setTimeout(() => void flush(), PUSH_DELAY_MS);
}

/** Sends pending local changes: to the server for popui_get, and to the model's context. */
function flush(): Promise<void> {
  clearTimeout(pushTimer);
  flushing = flushing.then(async () => {
    if (!dirty && pendingError === undefined) return;
    const extra: Record<string, unknown> = {};
    if (dirty) Object.assign(extra, { push: true, state });
    if (pendingError !== undefined) extra.error = pendingError;
    const pushed = dirty;
    const error = pendingError;
    dirty = false;
    pendingError = undefined;
    try {
      const reply = await sync(extra);
      if (reply) revision = Math.max(revision, reply.revision);
    } catch (err) {
      console.warn("[popui] push failed", err);
    }
    if (pushed || error) await updateModelContext(error ?? null);
  });
  return flushing;
}

async function updateModelContext(error: string | null): Promise<void> {
  if (!app.getHostCapabilities()?.updateModelContext) return;
  try {
    await app.updateModelContext({
      content: [{ type: "text", text: error ? `PopUI "${name}" failed to render: ${error}` : contextText() }],
    });
  } catch (err) {
    console.warn("[popui] context update failed", err);
  }
}

/**
 * The host replays the latest of these to the model on every turn that follows
 * a change, so a large state is reduced to the keys that differ from the state
 * the model last supplied or was shown.
 */
function contextText(): string {
  const full = JSON.stringify(state);
  if (full.length <= CONTEXT_FULL_STATE_MAX || !isRecord(state) || !isRecord(baseline)) {
    return `PopUI "${name}" state: ${full}`;
  }
  const changed: Record<string, unknown> = {};
  for (const key of new Set([...Object.keys(state), ...Object.keys(baseline)])) {
    if (JSON.stringify(state[key]) !== JSON.stringify(baseline[key])) changed[key] = state[key] ?? null;
  }
  return `PopUI "${name}" keys the user changed (popui_get for the rest): ${JSON.stringify(changed)}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Takes in what the server holds: a newer component, or a state another writer set. */
function apply(payload: Payload): void {
  if (payload.build !== build) {
    if (payload.code) load(payload);
    return;
  }
  if (payload.revision > revision && payload.writer !== instance && payload.hasState) {
    // The other writer wins over an unsent local edit.
    clearTimeout(pushTimer);
    dirty = false;
    state = payload.state;
    if (payload.writer === "model") baseline = payload.state;
    hasState = true;
    emit();
  }
  revision = Math.max(revision, payload.revision);
}

let polling = false;

/**
 * Holds one sync call open at a time. MCP Apps lets a view call its server but
 * not the reverse, so this is how a popui_set from the model arrives.
 */
async function poll(): Promise<void> {
  if (polling || !canSync) return;
  polling = true;
  let failures = 0;
  while (failures < MAX_SYNC_FAILURES) {
    if (document.hidden) {
      await new Promise<void>((resolve) =>
        document.addEventListener("visibilitychange", () => resolve(), { once: true }),
      );
      continue;
    }
    try {
      const reply = await sync({ wait: true });
      if (reply) apply(reply);
      failures = 0;
    } catch (err) {
      failures += 1;
      console.warn("[popui] sync failed", err);
      await new Promise((resolve) => setTimeout(resolve, 1000 * 2 ** failures));
    }
  }
  polling = false;
}

// ---------------------------------------------------------------------------
// Running the component
// ---------------------------------------------------------------------------

let evaluations = 0;

/**
 * Turns compiled code into a component. The sandbox's policy allows inline
 * scripts and forbids `eval` and `new Function`, so the code is run by
 * inserting a script element.
 */
function evaluate(code: string): React.ComponentType {
  const key = `__popui_module_${evaluations++}`;
  const holder = window as unknown as Record<string, unknown>;
  const script = document.createElement("script");
  script.textContent = `window[${JSON.stringify(key)}]=function(require,module,exports,React){${code}\n};`;
  document.head.appendChild(script);
  script.remove();

  const factory = holder[key] as
    | ((require: unknown, module: unknown, exports: unknown, react: unknown) => void)
    | undefined;
  delete holder[key];
  if (!factory) throw new Error("The host's content security policy blocked the component.");

  const module = { exports: {} as Record<string, unknown> };
  const require = (id: string) => {
    if (id in modules) return modules[id];
    throw new Error(`Cannot import "${id}".`);
  };
  factory(require, module, module.exports, React);

  const component = module.exports.default;
  if (typeof component !== "function" && typeof component !== "object") {
    throw new Error("The module's default export is not a React component.");
  }
  return component as React.ComponentType;
}

class Boundary extends React.Component<
  { children: React.ReactNode },
  { error: Error | null }
> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error) {
    reportError(error);
  }

  componentDidMount() {
    reportNaturalWidth();
    if (!this.state.error) {
      // Clears an error an earlier build left on the server.
      pendingError = null;
      void flush();
    }
  }

  render() {
    return this.state.error ? <Problem text={describe(this.state.error)} /> : this.props.children;
  }
}

function Problem({ text }: { text: string }) {
  return (
    <pre
      style={{
        margin: 0,
        padding: "12px 14px",
        font: "12px/1.5 var(--font-mono, ui-monospace, monospace)",
        whiteSpace: "pre-wrap",
        color: "var(--color-text-danger, #b42318)",
      }}
    >
      {text}
    </pre>
  );
}

function Notice({ text }: { text: string }) {
  return (
    <div
      style={{
        padding: "12px 14px",
        font: "13px/1.5 var(--font-sans, system-ui, sans-serif)",
        color: "var(--color-text-secondary, GrayText)",
      }}
    >
      {text}
    </div>
  );
}

/**
 * Tells a window host how wide the interface wants to be, so the window can
 * fit it. The frame is as wide as the window, so the width is measured with
 * the root shrunk to its content. A chat host ignores the argument.
 */
function reportNaturalWidth(): void {
  setTimeout(() => {
    const el = document.getElementById("popui-root");
    if (!el) return;
    const previous = el.style.width;
    el.style.width = "max-content";
    const naturalWidth = Math.ceil(el.getBoundingClientRect().width);
    el.style.width = previous;
    if (naturalWidth > 0) void sync({ naturalWidth }).catch(() => {});
    // Tailwind writes its styles a moment after the first render.
  }, 250);
}

/** Name and message only: a stack from an inline script in a sandbox names nothing useful. */
function describe(error: unknown): string {
  return error instanceof Error ? `${error.name}: ${error.message}` : String(error);
}

/** A failed render goes back to the model, which wrote the component and can fix it. */
function reportError(error: unknown): void {
  pendingError = describe(error);
  void flush();
}

function load(payload: Payload): void {
  if (!payload.code) return;
  clearTimeout(pushTimer);
  dirty = false;
  name = payload.name;
  build = payload.build;
  revision = payload.revision;
  hasState = payload.hasState;
  state = payload.state;
  baseline = payload.state;

  try {
    const Component = evaluate(payload.code);
    // The key remounts the tree, so no state survives from the previous build.
    root.render(
      <Boundary key={`${build}:${evaluations}`}>
        <Component />
      </Boundary>,
    );
  } catch (error) {
    root.render(<Problem text={describe(error)} />);
    reportError(error);
  }
}

// ---------------------------------------------------------------------------
// Host wiring
// ---------------------------------------------------------------------------

function applyHostContext(context: McpUiHostContext | undefined): void {
  if (!context) return;
  if (context.theme) applyDocumentTheme(context.theme);
  if (context.styles?.variables) applyHostStyleVariables(context.styles.variables);
  if (context.styles?.css?.fonts) applyHostFonts(context.styles.css.fonts);
}

function textOf(content: unknown): string {
  if (!Array.isArray(content)) return "";
  return content
    .map((block) => (block?.type === "text" ? String(block.text) : ""))
    .join("\n")
    .trim();
}

app.ontoolinput = (params) => {
  const requested = params.arguments?.name;
  if (typeof requested === "string" && !name) name = requested;
};

app.ontoolresult = (result) => {
  if (result.isError) {
    root.render(<Notice text={textOf(result.content) || "The interface could not be shown."} />);
    return;
  }
  const payload = (result._meta as { popui?: Payload } | undefined)?.popui;
  if (payload) {
    load(payload);
    void poll();
    return;
  }
  // The host did not forward `_meta`: fetch the component by name instead.
  if (!canSync || !name) {
    root.render(<Notice text="This host did not deliver the interface to the view." />);
    return;
  }
  sync({})
    .then((reply) => {
      if (reply) load(reply);
      void poll();
    })
    .catch((error) => root.render(<Problem text={describe(error)} />));
};

app.ontoolcancelled = () => root.render(<Notice text="Cancelled." />);

app.onhostcontextchanged = (context) => applyHostContext(context);

app.onteardown = async () => {
  await flush();
  return {};
};

app
  .connect()
  .then(() => {
    canSync = Boolean(app.getHostCapabilities()?.serverTools);
    applyHostContext(app.getHostContext());
  })
  .catch((error) => root.render(<Problem text={describe(error)} />));
