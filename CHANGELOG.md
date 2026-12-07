# Changelog

## 0.2.0

PopUI is a Claude Code plugin. The Electron companion app and Claude Desktop support are removed.

- **Rendering:** an interface opens in a browser window served from a loopback address, without browser
  chrome where Chrome, Edge, Brave or Chromium is installed, in place of an Electron window.
- **Transport:** stdio, built on the MCP TypeScript SDK v2. The SSE server on port 3001 and the bundled
  `mcp-remote` proxy are removed.
- **No chat injection:** a plugin module turns a button press into the session's next turn. The JXA script
  that typed into Claude Desktop is removed, and with it the macOS-only restriction and the Accessibility
  permission.
- **Tools:** the single `pop-ui` tool with five modes is replaced by `popui_show`, `popui_save`, `popui_get`
  and `popui_set`. `describe` is removed. `list` is `popui_get` with no name.
- **Panels:** `popui_show` accepts a declarative `panel` spec, so a control panel needs no component.
- **Component contract:** a component default-exports a function and calls `useSharedState` from `"popui"`.
  The `forwardRef` handle with `getState`, `setState` and `describeState`, and `window.api.sendToHost`, are
  removed. Components saved by 0.1.x need rewriting; `examples/` is rewritten.
- **Compilation:** TSX compiles on the server with sucrase, so `popui_save` returns syntax errors. Render
  errors are reported through `popui_get`.
- **State:** persisted beside each interface in `~/.popui/interfaces` (0.1.x used Electron's `userData`
  folder; nothing is migrated). `popui_set` takes a `patch`; `popui_get` takes `since`.
- **Guidance:** the component contract and usage move from the tool description into two skills, `popui` and
  `popui-component`, served over MCP Skills and shipped as a Claude Code plugin with a `popui-builder` agent.
- **Packaging:** a Claude Code plugin replaces the signed and notarized macOS app, and the edit of
  `claude_desktop_config.json` it made on first launch.
- **Without the module:** `node dist/server.js wait <address>` is a background command that exits when a
  button is pressed.
- **Render check:** `popui_save` renders a component once in a headless browser and returns a render failure.
- **Deleting:** `popui_set` with `delete: true` removes a saved interface.
- **Install:** `claude plugin install popui --marketplace kelnishi/PopUI`. The marketplace entry installs from
  the `plugin` branch, which carries the built server.
- **Fixed:** an interface name could contain path separators and write outside the interfaces folder.
