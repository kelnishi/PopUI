// A local stand-in for a chat host, for developing and checking the view.
// It starts dist/server.js over stdio, and serves a page that plays the
// model's side (calling tools) and frames each shown interface under the
// sandbox and content security policy the MCP Apps spec prescribes.
import * as http from "node:http";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const port = Number(process.env.PORT || 4700);

// The policy from the MCP Apps spec (2026-01-26, "Host Behavior") for a
// resource that declares no domains.
const CSP =
  "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; " +
  "img-src 'self' data:; media-src 'self' data:; connect-src 'none'";

const client = new Client(
  { name: "popui-dev-host", version: "0" },
  {
    capabilities: {
      extensions: { "io.modelcontextprotocol/ui": { mimeTypes: ["text/html;profile=mcp-app"] } },
    },
  },
);
await client.connect(
  new StdioClientTransport({
    command: process.execPath,
    args: [path.join(root, "dist/server.js")],
    // The transport passes a reduced environment unless given one; POPUI_HOME must reach the server.
    env: process.env,
    stderr: "inherit",
  }),
);

const hostScript = (
  await build({
    entryPoints: [path.join(root, "scripts/dev-host/host.ts")],
    bundle: true,
    format: "iife",
    platform: "browser",
    write: false,
  })
).outputFiles[0].text;

const page = `<!doctype html><meta charset="utf-8"><title>PopUI dev host</title>
<style>
body{font:13px system-ui;margin:0;display:grid;grid-template-columns:420px 1fr;height:100vh}
#left{padding:12px;border-right:1px solid #ccc;overflow:auto}#right{padding:12px;overflow:auto}
textarea{width:100%;height:150px;font:12px ui-monospace,monospace;box-sizing:border-box}
pre{white-space:pre-wrap;font:11px ui-monospace,monospace;background:#f4f4f4;padding:6px;margin:4px 0}
iframe{border:1px solid #ccc;border-radius:8px;width:100%;display:block;margin-bottom:12px}
button{margin:4px 4px 4px 0}
</style>
<div id="left">
  <b>Model side</b> — call a tool<br>
  <select id="tool"><option>popui_show<option>popui_save<option>popui_get<option>popui_set</select>
  <button id="theme">toggle theme</button>
  <textarea id="args">{ "name": "tone", "panel": { "title": "Tone", "fields": [
  { "key": "hue", "type": "slider", "max": 360, "value": 210 },
  { "key": "mode", "type": "select", "options": ["warm", "cool"] },
  { "key": "locked", "type": "toggle" } ],
  "actions": [ { "label": "Apply", "message": "Apply this tone." } ] } }</textarea>
  <button id="call">Call</button>
  <div id="log"></div>
</div>
<div id="right"></div>
<script>${hostScript.replace(/<\/script/gi, "<\\/script")}</script>`;

const json = (res, value) => {
  res.writeHead(200, { "content-type": "application/json" });
  res.end(JSON.stringify(value));
};

http
  .createServer(async (req, res) => {
    try {
      if (req.method === "GET" && req.url === "/") {
        res.writeHead(200, { "content-type": "text/html" });
        res.end(page);
      } else if (req.method === "GET" && req.url === "/view") {
        const { contents } = await client.readResource({ uri: "ui://popui/view.html" });
        res.writeHead(200, { "content-type": "text/html", "content-security-policy": CSP });
        res.end(contents[0].text);
      } else if (req.method === "POST" && req.url === "/call") {
        let body = "";
        for await (const chunk of req) body += chunk;
        json(res, await client.callTool(JSON.parse(body)));
      } else {
        res.writeHead(404).end();
      }
    } catch (error) {
      res.writeHead(500, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: String(error?.message ?? error) }));
    }
  })
  .listen(port, process.env.HOST || "127.0.0.1", () => console.log(`PopUI dev host: port ${port}`));
