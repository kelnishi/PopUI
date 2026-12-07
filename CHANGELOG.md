# Changelog

## 0.2.0

PopUI is an MCP Apps server. The Electron companion app is removed.

- **Rendering:** interfaces render inline in the host through one MCP App resource (`ui://popui/view.html`),
  in place of an Electron window per interface.
- **Transport:** stdio, built on the MCP TypeScript SDK v2. The SSE server on port 3001 and the bundled
  `mcp-remote` proxy are removed.
- **No chat injection:** a button's message reaches the model as a plugin prompt (Claude Code) or the result
  of `popui_wait`. The JXA script that typed into Claude Desktop is removed, and with it the macOS-only
  restriction and the Accessibility permission. The view does not use the host's `ui/message`.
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
- **Packaging:** an MCP Bundle (`npm run pack:mcpb`) replaces the signed and notarized macOS app, and the
  edit of `claude_desktop_config.json` it made on first launch.
- **Windows:** in a host that draws no panel, `popui_show` opens the interface in a browser window served
  from a loopback address. `popui wait <address>` is a background command that exits when a button is pressed.
- **Claude Code:** a plugin module turns a button press in a window into the session's next turn. The window
  opens without browser chrome where Chrome, Edge, Brave or Chromium is installed.
- **Render check:** `popui_save` renders a component once in a headless browser and returns a render failure.
- **Deleting:** `popui_set` with `delete: true` removes a saved interface.
- **Install:** `claude plugin install popui --marketplace kelnishi/PopUI`. The marketplace entry installs from
  the `plugin` branch, which carries the built server.
- **Fixed:** an interface name could contain path separators and write outside the interfaces folder.
