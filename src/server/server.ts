import { McpServer, type CallToolResult } from "@modelcontextprotocol/server";
import {
  RESOURCE_MIME_TYPE,
  getUiCapability,
  registerAppResource,
  registerAppTool,
} from "@modelcontextprotocol/ext-apps/server";
import type { SkillCatalog } from "@modelcontextprotocol/server/ext/skills";
import { z } from "zod";
import { compile } from "./compile.ts";
import { panelSchema, panelSource } from "./panel.ts";
import type { Popout } from "./popout.ts";
import { MODEL, Store, slug } from "./store.ts";
import { payload, sync } from "./sync.ts";

export const VIEW_URI = "ui://popui/view.html";

export interface ServerOptions {
  store?: Store;
  /** The skills the server offers to hosts that support MCP Skills. */
  skills?: SkillCatalog;
  /** Shows interfaces in a browser window where the host cannot render them. */
  popout?: Popout;
  /** The shell command that waits on a window's buttons, e.g. `node /path/server.js wait`. */
  waitCommand?: string;
  /**
   * True where a plugin module listens for button presses and starts a turn
   * (Claude Code). Such a host draws no view, so the window opens at once.
   */
  bridged?: boolean;
  /** How long a host that declared no MCP Apps support gets to draw the view before a window opens. */
  fallbackMs?: number;
  /** The built view document served at {@link VIEW_URI}. */
  viewHtml: string;
  version?: string;
}

export function createServer(options: ServerOptions): McpServer {
  const store = options.store ?? new Store();
  const server = new McpServer({ name: "popui", version: options.version ?? "0.0.0" });

  options.skills?.attach(server);

  const hostRendersApps = () =>
    getUiCapability(server.server.getClientCapabilities())?.mimeTypes?.includes(
      RESOURCE_MIME_TYPE,
    ) ?? false;

  registerAppResource(
    server,
    "PopUI view",
    VIEW_URI,
    { description: "The frame that renders a PopUI interface." },
    async () => ({
      contents: [
        {
          uri: VIEW_URI,
          mimeType: RESOURCE_MIME_TYPE,
          text: options.viewHtml,
          _meta: { ui: { prefersBorder: true } },
        },
      ],
    }),
  );

  server.registerTool(
    "popui_save",
    {
      title: "Save interface",
      description:
        "Compile and save a TSX component as interface `name`. Displays nothing. " +
        "Contract: popui-component skill.",
      inputSchema: z.object({ name: z.string(), tsx: z.string() }),
    },
    async ({ name: rawName, tsx }): Promise<CallToolResult> => {
      const name = slug(rawName);
      if (!name) return failure("name must contain a letter or digit.");
      const compiled = compile(tsx);
      if (!compiled.ok) return failure(compiled.error);
      const entry = store.put(name, tsx, compiled.code);
      // A component that compiles can still fail when it runs, so it is
      // rendered once out of sight where a browser allows.
      const verdict = await options.popout?.check(name, entry.build);
      if (typeof verdict === "string") {
        return failure(`Saved "${name}", but it fails to render: ${verdict}`);
      }
      return ok(`Saved "${name}".${verdict === null ? " It renders." : " Not rendered yet."}`);
    },
  );

  registerAppTool(
    server,
    "popui_show",
    {
      title: "Show interface",
      description:
        "Show an interactive interface inline, sharing its state with the user. Pass `panel` to " +
        "build a control panel from a spec, or only `name` to show a saved interface. " +
        "Usage: popui skill.",
      inputSchema: z.object({
        name: z.string(),
        panel: panelSchema.optional(),
        state: z.unknown().optional().describe("Initial state override."),
        window: z.boolean().optional().describe("Open in a browser window instead of inline."),
        close: z.boolean().optional().describe("Close its window instead of showing."),
      }),
      _meta: { ui: { resourceUri: VIEW_URI } },
    },
    async ({ name: rawName, panel, state, window, close }): Promise<CallToolResult> => {
      const name = slug(rawName);
      if (!name) return failure("name must contain a letter or digit.");
      if (close) {
        return ok(
          options.popout?.closeWindow(name)
            ? `Closed "${name}".`
            : `"${name}" has no window open; an inline panel stays in the chat.`,
        );
      }
      if (panel) {
        const source = panelSource(panel);
        const compiled = compile(source);
        if (!compiled.ok) return failure(compiled.error);
        // A changed spec keeps the values of the fields it still has.
        store.put(name, source, compiled.code, { keepState: true });
      }
      let entry = store.get(name);
      if (!entry) return failure(notFound(name, store));
      if (state !== undefined) {
        entry = store.setState(name, coerceState(state), MODEL) ?? entry;
      }

      // The model is told a state only when it did not just supply it.
      let text = `Showing "${name}" (revision ${entry.revision}).`;
      if (state === undefined && entry.state !== undefined) {
        text += ` State: ${JSON.stringify(entry.state)}`;
      }
      const popout = options.popout;
      const waitHint = (url: string) =>
        options.bridged
          ? ` (${url}) A button press arrives as a message; do not wait for it.`
          : options.waitCommand
            ? ` Its buttons do not reach the chat: run \`${options.waitCommand} ${url}\` in the background; it exits with the button's message.`
            : " Its buttons do not reach the chat; popui_get returns their messages.";
      if ((window || options.bridged) && popout) {
        const url = await popout.show(name);
        // No `_meta`: a host that does render the view would otherwise draw it twice.
        return ok(`${text} Opened in a window.${waitHint(url)}`);
      }
      // Hosts exist that draw the view without declaring the capability, so an
      // undeclared host is given the view and a moment to connect it. A window
      // opens only if no view has called back by then.
      if (popout && !hostRendersApps() && !store.hostViewSeen) {
        const url = await popout.url(name);
        setTimeout(() => {
          if (!store.hostViewSeen) void popout.show(name);
        }, options.fallbackMs ?? 4000).unref();
        text += ` If the host draws no panel, it opens in a browser window.${waitHint(url)}`;
      }
      return {
        content: [{ type: "text", text }],
        // `_meta` reaches the view and stays out of the model's context.
        _meta: { popui: payload(entry, true) },
      };
    },
  );

  server.registerTool(
    "popui_get",
    {
      title: "Read interface state",
      description:
        "Read an interface's state, including the user's edits. `since` (a revision) returns " +
        '"unchanged" when nothing moved. Without `name`, lists saved interfaces.',
      inputSchema: z.object({ name: z.string().optional(), since: z.number().optional() }),
      annotations: { readOnlyHint: true },
    },
    async ({ name: rawName, since }): Promise<CallToolResult> => {
      if (rawName === undefined) return ok(JSON.stringify(store.list()));
      const name = slug(rawName);
      const entry = store.get(name);
      if (!entry) return failure(notFound(name, store));
      const messages = await store.takeMessages(name);
      if (since === entry.revision && !entry.error && !messages.length) return ok("unchanged");
      const report: Record<string, unknown> = { revision: entry.revision };
      if (messages.length) report.messages = messages;
      if (entry.state !== undefined) report.state = entry.state;
      else report.note = "not rendered yet";
      if (entry.error) report.renderError = entry.error;
      if (store.openViews(name) === 0) report.open = false;
      return ok(JSON.stringify(report));
    },
  );

  server.registerTool(
    "popui_set",
    {
      title: "Change interface state",
      description:
        "Change an interface's state; an open view updates in place. `patch` merges top-level " +
        "keys, `state` replaces everything.",
      inputSchema: z.object({
        name: z.string(),
        patch: z.record(z.string(), z.unknown()).optional(),
        state: z.unknown().optional(),
        delete: z.boolean().optional().describe("Delete the saved interface."),
      }),
    },
    async ({ name: rawName, patch, state, delete: remove }): Promise<CallToolResult> => {
      const name = slug(rawName);
      const current = store.get(name);
      if (!current) return failure(notFound(name, store));
      if (remove) {
        options.popout?.closeWindow(name);
        store.remove(name);
        return ok(`Deleted "${name}".`);
      }

      let next: unknown;
      if (state !== undefined) next = coerceState(state);
      else if (patch) {
        if (!isPlainObject(current.state)) {
          return failure("patch needs an object state to merge into; send state instead.");
        }
        next = { ...current.state, ...patch };
      } else return failure("Pass patch or state.");

      const entry = store.setState(name, next, MODEL)!;
      return ok(
        `revision ${entry.revision}` + (store.openViews(name) > 0 ? "" : "; no view is open"),
      );
    },
  );

  // Called by the view, hidden from the model. One call both reports what the
  // view has (its state, a render error) and waits for what it lacks.
  registerAppTool(
    server,
    "popui_sync",
    {
      description: "Internal: keeps a PopUI view and the server's copy of its state in step.",
      inputSchema: z.object({
        name: z.string(),
        instance: z.string(),
        build: z.string().optional(),
        revision: z.number().optional(),
        push: z.boolean().optional(),
        state: z.unknown().optional(),
        error: z.string().nullable().optional(),
        wait: z.boolean().optional(),
        message: z.string().optional(),
      }),
      _meta: { ui: { resourceUri: VIEW_URI, visibility: ["app"] } },
    },
    async (args): Promise<CallToolResult> => {
      store.hostViewSeen = true;
      const reply = await sync(store, args);
      if (!reply) return failure(notFound(slug(args.name), store));
      return { content: [{ type: "text", text: "ok" }], structuredContent: reply };
    },
  );

  server.registerTool(
    "popui_wait",
    {
      title: "Wait for a button",
      description:
        "Wait for the user to press a button in an interface; returns its message and the state. " +
        "With a shell, use the background command popui_show names instead.",
      inputSchema: z.object({
        name: z.string(),
        timeout_s: z.number().min(1).max(600).optional().describe("Default 90."),
      }),
      annotations: { readOnlyHint: true },
    },
    async ({ name: rawName, timeout_s }): Promise<CallToolResult> => {
      const name = slug(rawName);
      if (!store.get(name)) return failure(notFound(name, store));
      const messages = await store.takeMessages(name, (timeout_s ?? 90) * 1000);
      const entry = store.get(name)!;
      const report: Record<string, unknown> = { revision: entry.revision };
      if (messages.length) report.messages = messages;
      else report.note = "no button pressed";
      if (entry.state !== undefined) report.state = entry.state;
      return ok(JSON.stringify(report));
    },
  );

  return server;
}

/** Accepts a state that arrives as a JSON string, which models sometimes send. */
function coerceState(state: unknown): unknown {
  if (typeof state !== "string") return state;
  const text = state.trim();
  if (!text.startsWith("{") && !text.startsWith("[")) return state;
  try {
    return JSON.parse(text);
  } catch {
    return state;
  }
}

function notFound(name: string, store: Store): string {
  const saved = store.list();
  return (
    `No interface named "${name}".` +
    (saved.length
      ? ` Saved interfaces: ${saved.join(", ")}.`
      : " None are saved yet.")
  );
}

function ok(text: string): CallToolResult {
  return { content: [{ type: "text", text }] };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function failure(text: string): CallToolResult {
  return { content: [{ type: "text", text }], isError: true };
}
