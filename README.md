# PopUI

![MCP Apps](https://img.shields.io/badge/MCP-Apps-blueviolet)
[![GitHub release](https://img.shields.io/github/v/release/kelnishi/PopUI?label=release)](https://github.com/kelnishi/PopUI/releases/latest)

A session is a poor place to tune a value, pick among options or move a piece on a board: the user describes
in words what a control would let them do directly. PopUI lets Claude put that control on screen, and keeps
one **state** behind it that the user edits by hand and Claude edits through tools.

PopUI is built for **Claude Code**, where it is a plugin: the interface opens in a window beside the session,
and pressing one of its buttons starts the session's next turn. It is also an
[MCP Apps](https://github.com/modelcontextprotocol/ext-apps) server, so a chat host that supports MCP Apps
draws the same interface inline.

## What it adds to a host

A host's own MCP Apps render interfaces that a server's author built in advance. PopUI's interface is made
during the conversation, for the question at hand:

- **The model makes the interface.** A control panel is a short spec; anything else is a React component.
- **State is shared.** The user's edits reach the model, and the model's edits appear in the view the user
  is looking at, without a new frame.
- **The interface can speak.** A button's message reaches Claude as a turn of its own in Claude Code, and
  as the result of `popui_wait` in a chat host. PopUI never types into the chat for the user.
- **Interfaces persist.** Each is saved by name with its last state, and shows again in a later session.

## Tools

| Tool | Does |
|---|---|
| `popui_show` | Shows an interface inline, from a `panel` spec or the name of a saved one. |
| `popui_save` | Compiles and saves a TSX component under a name, and renders it once out of sight to report a failure. Displays nothing. |
| `popui_get` | Reads the state, including the user's edits; without a name, lists saved interfaces. |
| `popui_set` | Merges a `patch` into the state, or replaces it; an open view updates in place. `delete` removes the interface. |
| `popui_wait` | Holds until the user presses a button, then returns its message and the state. |

A panel needs no code:

```json
{ "name": "tone",
  "panel": { "title": "Tone",
    "fields": [ { "key": "hue", "type": "slider", "max": 360, "value": 210 },
                { "key": "mode", "type": "select", "options": ["warm", "cool"] },
                { "key": "locked", "type": "toggle" } ],
    "actions": [ { "label": "Apply", "message": "Apply this tone." } ] } }
```

Field types are `slider`, `number`, `toggle`, `select`, `text` and `color`. `examples/` holds two written
components.

## What it costs the session

An interface is only worth showing if it is cheaper than the typing it replaces, so the design counts tokens:

- **Five tool definitions, about 750 tokens,** are all a session carries until it uses PopUI. How to use it
  lives in two skills that load on demand: `popui` for the session, `popui-component` for whoever writes a
  component.
- **A panel spec is about a hundred tokens.** A component is one to three thousand, so the `popui` skill
  sends that work to a subagent (`popui-builder`), and its source never enters the session.
- **State travels as little as possible.** `popui_get` answers `unchanged` to a `since` revision,
  `popui_set` takes a `patch`, and the view tells the model about a large state by its changed keys.
- **A component's errors go to the model.** A syntax error is the result of `popui_save`. So is a render
  failure where Chrome, Edge, Brave or Chromium is installed: the server renders the component once in a
  headless browser, in the same sandboxed frame a user's view gets. Elsewhere it appears in `popui_get`.

## Install

Build first: `npm install && npm run build`.

| Host | How |
|---|---|
| Claude Desktop | `npm run pack:mcpb`, then open `build/popui.mcpb`. |
| Claude Code | Add this folder as a plugin. It brings the server, both skills and the `popui-builder` agent. |
| Any MCP host | Run `node /path/to/popui/dist/server.js` as a stdio server. |

The server offers its skills over MCP Skills (`skill://popui/SKILL.md`), so a host that supports that
extension needs no separate skill install. Interfaces are stored in `~/.popui`, or in `POPUI_HOME`.

## In Claude Code

A coding session has nowhere to draw a frame, so the interface opens in a window of its own, and a button
press starts the session's next turn. Nothing is typed into the chat, and no tool call is held open.

- **The window** is a page on a loopback address with a random token in its path, framing the same view
  under the same content security policy. Chrome, Edge, Brave or Chromium shows it without tabs or an address
  bar, sized to the interface; any other machine gets a browser tab. `POPUI_BROWSER=default` forces the tab
  and `POPUI_BROWSER=none` opens nothing (the address is in the tool result).
- **A reload keeps the window.** The server takes the same address when it restarts (`~/.popui/window.json`),
  and the page starts again with it. A window whose session has ended closes itself after two minutes.
- **The press** is carried by a module of the plugin (`hooks/register.ts`). It listens to the server on the
  window's address and submits the button's message, with the state, as a prompt.

A session with a shell and no such module can wait on a window itself, with a background command that exits
on a press:

```sh
node dist/server.js wait <window address>   # prints {"messages":[…],"revision":…,"state":…}
```

## How it works

A stdio server holds each interface's compiled component and state. `popui_show` is bound to one MCP App
resource, `ui://popui/view.html`: a frame containing React, Tailwind and lucide icons, which receives the
component named by the call and runs it.

- **Components compile on the server.** The frame's content security policy forbids `eval`, so the server
  turns TSX into plain JavaScript and the frame runs it as an inline script, which the policy allows.
- **The view polls for the model's edits.** MCP Apps lets a view call its server and not the reverse, so the
  view holds one `popui_sync` call open and the server answers it when the state changes.
- **The frame has no network.** A component imports only `react`, `lucide-react` and `popui`.

## Develop

```sh
npm run check      # type-check, build, test
npm run dev:host   # a local page that plays the host: calls tools, frames the view
```

`scripts/dev-host.mjs` frames the view under the sandbox attributes and the content security policy the
MCP Apps specification prescribes, which is the quickest way to see a change to `src/view/`.

## Sponsorship

[Sponsor me](https://github.com/sponsors/kelnishi) or
[connect on LinkedIn](https://www.linkedin.com/in/kelnishi) if you would like to collaborate.
