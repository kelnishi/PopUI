import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { loadSkills } from "@modelcontextprotocol/server/ext/skills/node";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { createServer } from "./server.ts";
import { Store } from "./store.ts";

declare const POPUI_VERSION: string;

// The build writes view.html next to this file; skills/ sits beside dist/.
const here = path.dirname(fileURLToPath(import.meta.url));
const viewHtml = fs.readFileSync(path.join(here, "view.html"), "utf8");
const skills = await loadSkills(path.join(here, "..", "skills"), {
  // stdout carries the protocol, so diagnostics go to stderr.
  onWarning: (warning) => console.error("[popui] skill:", JSON.stringify(warning)),
});

// One store for the process, so every connection sees the same interfaces.
const store = new Store();

serveStdio(() => createServer({ store, skills, viewHtml, version: POPUI_VERSION }), {
  onerror: (error) => console.error("[popui]", error.message),
});
