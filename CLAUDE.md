# PopUI

PopUI is a stdio MCP Apps server: the model makes an interface, the host renders it inline, and one JSON
state is shared between the user and the model. `README.md` states the design; this file states what a
session working on the code needs beyond it.

## Where the project is

- **0.2.0 is on `modernize/mcp-apps`, unreleased.** `main` holds 0.1.2, an Electron app with a different architecture; `CHANGELOG.md` lists the differences.
- **Seen in one real host.** Claude Code is the primary host, tested through a play session: windows, button
  presses as turns, `popui_set` in place, reload, close. Claude Desktop's chat draws a panel inline, takes
  the user's edits and shows `popui_set` in place. ChatGPT and VS Code are
  untested. `scripts/dev-host.mjs` is the stand-in host, checked in Chromium and WebKit.
- **A host's declared capability is not evidence.** Claude Desktop draws views without declaring
  `io.modelcontextprotocol/ui`, and the desktop app's Code tab draws none. `popui_show` therefore decides
  by whether a view calls `popui_sync` (`Store.hostViewSeen`), and opens a browser
  window (`src/server/popout.ts`) when none does.
- **No native app, by decision.** Nothing here is signed or notarized. A request for a window outside the
  chat is answered by the host's `fullscreen` and `pip` display modes, which the view does not yet request.
- **The plugin installs from the `plugin` branch,** not from `main`: `dist/` is ignored by git, and
  `npm run release:plugin` commits HEAD plus its build there (`.claude-plugin/marketplace.json` names the
  branch). A change reaches users only when that branch is rebuilt and pushed.
- **`mcp-remote/`** in the working tree is an untracked checkout of `kelnishi/mcp-remote`. Nothing references it.

## Constraints that shape the code

- **Token cost is the design budget.** Tool descriptions stay short because every session pays for them;
  guidance goes in `skills/`. A change that adds words to a tool definition needs a reason a skill cannot
  serve. `test/server.test.ts` pins that compiled code stays out of the text the model reads.
- **The view cannot use `eval` or `new Function`.** `scripts/build.mjs` warns when the view bundle contains
  either. Components run by inline script injection (`evaluate` in `src/view/main.tsx`).
- **`hooks/register.ts` runs inside Claude Code, not in Node.** It has no DOM and no Node API; it reaches
  the server only through `$.http.fetch`. `claude plugin validate .` checks it.
- **A view never calls `ui/message`.** A button's message goes to the server and reaches the model as a
  plugin prompt or a tool result. Claude Desktop holds a view's chat message as a draft, and typing for the
  user is what 0.2.0 exists to stop doing.
- **A component never runs in the server process.** The render check in `popui_save` uses a headless browser
  (`Popout.check`), because the server runs with the user's privileges and a component is model-written code.
- **A server instance holds no state.** `serveStdio` may call the `createServer` factory once per request
  (Claude Desktop does), so anything that must outlive a request lives in `Store` or `Popout`.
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
npm run release:plugin  # HEAD plus its dist/, committed to the plugin branch
```
