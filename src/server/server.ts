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
import { MODEL, Store, slug, type Entry } from "./store.ts";

export const VIEW_URI = "ui://popui/view.html";

/** How long a view's sync call is held open waiting for a change. */
const SYNC_HOLD_MS = 25_000;

export interface ServerOptions {
  store?: Store;
  /** The skills the server offers to hosts that support MCP Skills. */
  skills?: SkillCatalog;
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
      store.put(name, tsx, compiled.code);
      return ok(`Saved "${name}".`);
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
      }),
      _meta: { ui: { resourceUri: VIEW_URI } },
    },
    async ({ name: rawName, panel, state }): Promise<CallToolResult> => {
      const name = slug(rawName);
      if (!name) return failure("name must contain a letter or digit.");
      if (panel) {
        const source = panelSource(panel);
        const compiled = compile(source);
        if (!compiled.ok) return failure(compiled.error);
        store.put(name, source, compiled.code);
      }
      let entry = store.get(name);
      if (!entry) return failure(notFound(name, store));
      if (state !== undefined) {
        entry = store.setState(name, coerceState(state), MODEL) ?? entry;
      }

      // The model is told a state only when it did not just supply it.
      let text = `Showing "${name}".`;
      if (!hostRendersApps()) text += " This host does not render MCP Apps; the user cannot see it.";
      else if (state === undefined && entry.state !== undefined) {
        text += ` State: ${JSON.stringify(entry.state)}`;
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
      if (since === entry.revision && !entry.error) return ok("unchanged");
      const report: Record<string, unknown> = { revision: entry.revision };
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
      }),
    },
    async ({ name: rawName, patch, state }): Promise<CallToolResult> => {
      const name = slug(rawName);
      const current = store.get(name);
      if (!current) return failure(notFound(name, store));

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
      }),
      _meta: { ui: { resourceUri: VIEW_URI, visibility: ["app"] } },
    },
    async (args): Promise<CallToolResult> => {
      const name = slug(args.name);
      let entry = store.get(name);
      if (!entry) return failure(notFound(name, store));
      store.touch(name, args.instance);

      if (args.error !== undefined) store.setError(name, args.error);
      // A push from a view holding an older component describes a state the
      // current component may not accept, so it is dropped.
      if (args.push && args.build === entry.build) {
        entry = store.setState(name, args.state, args.instance) ?? entry;
      } else if (args.wait) {
        entry =
          (await store.wait(name, { build: args.build, revision: args.revision }, SYNC_HOLD_MS)) ??
          entry;
        store.touch(name, args.instance);
      }

      return {
        content: [{ type: "text", text: "ok" }],
        structuredContent: payload(entry, entry.build !== args.build),
      };
    },
  );

  return server;
}

/** What a view needs to render an entry. The code is sent only when the view lacks it. */
function payload(entry: Entry, withCode: boolean): Record<string, unknown> {
  const out: Record<string, unknown> = {
    name: entry.name,
    build: entry.build,
    revision: entry.revision,
    writer: entry.writer,
    hasState: entry.state !== undefined,
  };
  if (entry.state !== undefined) out.state = entry.state;
  if (withCode) out.code = entry.code;
  return out;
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
