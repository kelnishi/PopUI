import { McpServer, type CallToolResult } from "@modelcontextprotocol/server";
import type { SkillCatalog } from "@modelcontextprotocol/server/ext/skills";
import { z } from "zod";
import { compile } from "./compile.ts";
import { panelSchema, panelSource } from "./panel.ts";
import type { Popout } from "./popout.ts";
import { MODEL, Store, slug } from "./store.ts";

export interface ServerOptions {
  store?: Store;
  /** The skills the server offers to hosts that support MCP Skills. */
  skills?: SkillCatalog;
  /** Shows interfaces in windows. Without it nothing is displayed, as in tests. */
  popout?: Popout;
  /** The shell command that waits on a window's buttons, e.g. `node /path/server.js wait`. */
  waitCommand?: string;
  /** True where the plugin's module listens for button presses and starts a turn. */
  bridged?: boolean;
  version?: string;
}

export function createServer(options: ServerOptions): McpServer {
  const store = options.store ?? new Store();
  const server = new McpServer({ name: "popui", version: options.version ?? "0.0.0" });

  options.skills?.attach(server);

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

  server.registerTool(
    "popui_show",
    {
      title: "Show interface",
      description:
        "Show an interactive interface in a window, sharing its state with the user. Pass `panel` to " +
        "build a control panel from a spec, or only `name` to show a saved interface. " +
        "Usage: popui skill.",
      inputSchema: z.object({
        name: z.string(),
        panel: panelSchema.optional(),
        state: z.unknown().optional().describe("Initial state override."),
        close: z.boolean().optional().describe("Close its window instead of showing."),
      }),
    },
    async ({ name: rawName, panel, state, close }): Promise<CallToolResult> => {
      const name = slug(rawName);
      if (!name) return failure("name must contain a letter or digit.");
      if (close) {
        return ok(
          options.popout?.closeWindow(name)
            ? `Closed "${name}".`
            : `"${name}" has no window open.`,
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
      if (!options.popout) return ok(text);
      const url = await options.popout.show(name);
      // The module finds the window's address in this text.
      return ok(
        options.bridged
          ? `${text} (${url}) A button press arrives as a message; do not wait for it.`
          : options.waitCommand
            ? `${text} A button press does not reach you by itself: run \`${options.waitCommand} ${url}\` in the background; it exits with the button's message.`
            : `${text} (${url}) popui_get returns button presses.`,
      );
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
