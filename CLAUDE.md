# PopUI

PopUI is a Claude Code plugin: the model makes an interface, a window beside the session shows it, and one
JSON state is shared between the user and the model. `README.md` states the design; this file states what a
session working on the code needs beyond it.

## Where the project is

- **0.2.0 is on `modernize/mcp-apps`, unreleased.** `main` holds 0.1.2, an Electron app with a different architecture; `CHANGELOG.md` lists the differences.
- **Claude Code is the only host.** A play session there covered windows, button presses as turns,
  `popui_set` in place, reload and close. Chat hosts are out of scope: an inline panel there has no way to
  start a turn, so a press needs the model to hold a call open.
- **No native app, by decision.** Nothing here is signed or notarized. The window is a Chromium `--app`
  window, or a browser tab where no such browser is installed.
- **The view speaks the MCP Apps protocol to its window,** not to a host. `src/popout/host.ts` is the
  `AppBridge` side, and it relays the view's sync calls to `POST /sync`. The server registers no UI resource.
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
- **A press travels window → server → module.** The view posts it to `/sync`, `Store` queues it, and
  `hooks/register.ts` reads `/wait/<name>` and submits it as a prompt. Nothing types for the user.
- **A component never runs in the server process.** The render check in `popui_save` uses a headless browser
  (`Popout.check`), because the server runs with the user's privileges and a component is model-written code.
- **A server instance holds no state.** `serveStdio` may call the `createServer` factory once per request
  (a host may), so anything that must outlive a request lives in `Store` or `Popout`.
- **A server cannot call a view.** Anything the model does to an open view goes through `Store.wait`.
- **The module finds the window's address in `popui_show`'s result text.** A change to that text needs the
  same change to the pattern in `hooks/register.ts`.
- **Skills are read by two loaders:** Claude Code's plugin loader and the SDK's MCP Skills catalog. Keep
  frontmatter to `name` and `description`, with `name` equal to the folder.

## Conventions

- **Pushing is granted in this repository** (Kelvin, 2026-12-06). Push branches as the App:
  `git-app push -u origin <branch>`.

- Server sources import with `.ts` extensions and run under Node's type stripping in tests; esbuild bundles
  them for `dist/`. The view is bundled into a single HTML file.
- `.claude-plugin/plugin.json` and `package.json` each carry the version.

```sh
npm run check      # tsc for server and view, build, node --test
npm run release:plugin  # HEAD plus its dist/, committed to the plugin branch
```
