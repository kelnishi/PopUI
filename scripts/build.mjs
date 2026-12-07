// Builds dist/view.html (the frame, with its script inlined) and dist/server.js.
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
const define = { POPUI_VERSION: JSON.stringify(pkg.version) };
const dist = path.join(root, "dist");
fs.mkdirSync(dist, { recursive: true });

// A view is one HTML document with no origin to load files from, so its
// script is inlined.
const view = await build({
  entryPoints: [path.join(root, "src/view/main.tsx")],
  bundle: true,
  format: "iife",
  platform: "browser",
  target: "es2022",
  minify: true,
  write: false,
  legalComments: "none",
  define: { ...define, "process.env.NODE_ENV": '"production"' },
});
const script = view.outputFiles[0].text.replace(/<\/script/gi, "<\\/script");
for (const banned of ["new Function(", "eval("]) {
  // The sandbox forbids both; a dependency that needs one would fail at run time.
  if (script.includes(banned)) console.warn(`warning: view bundle contains ${banned}`);
}
const template = fs.readFileSync(path.join(root, "src/view/view.html"), "utf8");
const html = template.replace("/*POPUI_BUNDLE*/", () => script);
fs.writeFileSync(path.join(dist, "view.html"), html);

// The page behind a pop-out window, built the same way.
const host = await build({
  entryPoints: [path.join(root, "src/popout/host.ts")],
  bundle: true,
  format: "iife",
  platform: "browser",
  target: "es2022",
  minify: true,
  write: false,
  legalComments: "none",
});
const hostScript = host.outputFiles[0].text.replace(/<\/script/gi, "<\\/script");
fs.writeFileSync(
  path.join(dist, "popout.html"),
  fs
    .readFileSync(path.join(root, "src/popout/host.html"), "utf8")
    .replace("/*POPUI_BUNDLE*/", () => hostScript),
);

await build({
  entryPoints: [path.join(root, "src/server/main.ts")],
  bundle: true,
  format: "esm",
  platform: "node",
  target: "node20",
  outfile: path.join(dist, "server.js"),
  legalComments: "none",
  define,
  banner: {
    js: '#!/usr/bin/env node\nimport { createRequire as __popuiRequire } from "node:module";\nconst require = __popuiRequire(import.meta.url);',
  },
});
fs.chmodSync(path.join(dist, "server.js"), 0o755);

const kb = (file) => `${Math.round(fs.statSync(path.join(dist, file)).size / 1024)} KB`;
console.log(`dist/view.html ${kb("view.html")}, dist/server.js ${kb("server.js")}`);
