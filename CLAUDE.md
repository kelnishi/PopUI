# PopUI

PopUI is a stdio MCP Apps server: the model makes an interface, the host renders it inline, and one JSON
state is shared between the user and the model. `README.md` states the design; this file states what a
session working on the code needs beyond it.

## Where the project is

- **0.2.0 is on `modernize/mcp-apps`, unreleased.** `main` holds 0.1.2, an Electron app with a different architecture; `CHANGELOG.md` lists the differences.
- **Verified in a stand-in host only.** `scripts/dev-host.mjs` frames the view under the specification's
  sandbox and content security policy, and the view was checked there in Chromium and WebKit. It has not
  been run in Claude Desktop, ChatGPT or VS Code. The first thing to confirm in a real host is that it
  allows a view's repeated `popui_sync` calls, since `popui_set` reaching an open view depends on them.
- **No native app, by decision.** Nothing here is signed or notarized. A request for a window outside the
  chat is answered by the host's `fullscreen` and `pip` display modes, which the view does not yet request.
- **The Claude Code plugin needs `dist/`,** which is ignored by git, so a plugin installed straight from
  GitHub has no server until `dist/` is published some other way (an npm package, or committed builds).
- **`mcp-remote/`** in the working tree is an untracked checkout of `kelnishi/mcp-remote`. Nothing references it.

## Constraints that shape the code

- **Token cost is the design budget.** Tool descriptions stay short because every session pays for them;
  guidance goes in `skills/`. A change that adds words to a tool definition needs a reason a skill cannot
  serve. `test/server.test.ts` pins that compiled code stays out of the text the model reads.
- **The view cannot use `eval` or `new Function`.** `scripts/build.mjs` warns when the view bundle contains
  either. Components run by inline script injection (`evaluate` in `src/view/main.tsx`).
- **A server cannot call a view.** Anything the model does to an open view goes through `Store.wait`.
- **Skills are read by two loaders:** Claude Code's plugin loader and the SDK's MCP Skills catalog. Keep
  frontmatter to `name` and `description`, with `name` equal to the folder.

## Conventions

- **Pushing is granted in this repository** (Kelvin, 2026-12-06). Push branches as the App:
  `git-app push -u origin <branch>`.

- Server sources import with `.ts` extensions and run under Node's type stripping in tests; esbuild bundles
  them for `dist/`. The view is bundled into a single HTML file.
- `manifest.json`, `.claude-plugin/plugin.json` and `package.json` each carry the version.

```sh
npm run check      # tsc for server and view, build, node --test
npm run dev:host   # stand-in host on http://127.0.0.1:4700
npm run pack:mcpb  # build/popui.mcpb
```
