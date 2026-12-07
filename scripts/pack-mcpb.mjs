// Stages the files an MCP Bundle needs under build/mcpb and packs build/popui.mcpb.
// The bundle carries no node_modules: dist/server.js has its dependencies inlined.
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const stage = path.join(root, "build", "mcpb");
fs.mkdirSync(path.join(stage, "dist"), { recursive: true });

for (const file of ["manifest.json", "dist/server.js", "dist/view.html", "dist/popout.html"]) {
  fs.copyFileSync(path.join(root, file), path.join(stage, file));
}
fs.copyFileSync(path.join(root, "Art/app.iconset/icon_512x512.png"), path.join(stage, "icon.png"));
fs.cpSync(path.join(root, "skills"), path.join(stage, "skills"), { recursive: true });

execFileSync(
  "npx",
  ["--yes", "@anthropic-ai/mcpb@2", "pack", stage, path.join(root, "build", "popui.mcpb")],
  { stdio: "inherit" },
);
