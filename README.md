# PopUI

![Claude Code plugin](https://img.shields.io/badge/Claude%20Code-plugin-d97757)

A session is a poor place to tune a value, pick among options or move a piece on a board: the user describes
in words what a control would let them do directly. PopUI lets Claude put that control on screen, and keeps
one **state** behind it that the user edits by hand and Claude edits through tools.

PopUI is a **Claude Code** plugin. The interface opens in a window beside the session, and pressing one of
its buttons starts the session's next turn.

<p align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/microwave-dark.png">
  <img src="docs/images/microwave-light.png" alt="A component: a microwave control panel with a countdown, selects, a keypad and Start" width="248">
</picture>
&nbsp;&nbsp;
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/charactersheet-dark.png">
  <img src="docs/images/charactersheet-light.png" alt="A component: a character sheet with selects, ability sliders and a colour field" width="312">
</picture>
</p>

## Install

```sh
claude plugin install popui --marketplace kelnishi/PopUI
```

Inside a session the same line works as `/plugin install popui --marketplace kelnishi/PopUI`. Start a new
session afterwards. The plugin brings the server, two skills, the `popui-builder` agent, and the module that
turns a button press into a turn. It needs Node 20 or later, and Claude Code 2.1.292 or later for the
one-line form; on an earlier version, add the marketplace and install in two steps:

```sh
claude plugin marketplace add kelnishi/PopUI
claude plugin install popui@popui
```

`claude plugin update popui@popui` takes a new release. A session that was open during the update keeps the
tool list it started with, so restart it.

Windows open without tabs or an address bar where Chrome, Edge, Brave or Chromium is installed. Any other
machine gets a tab in the default browser.

## Use

Ask for an interface in plain words. Claude chooses how to make it.

> Show me a panel with a hue slider, a warm/cool select and a locked toggle, with an Apply button.

| You want | Say | What happens |
|---|---|---|
| Labelled controls | "Give me a panel to tune these four values." | Claude sends a **panel spec**: a short list of fields and buttons. No code is written. |
| Anything a panel cannot draw | "Build a tic-tac-toe board I can play on." | Claude briefs the `popui-builder` agent, which writes a React **component** and saves it. Its source stays out of your session. |
| A saved interface again | "Show the `traits` panel." | Interfaces are saved by name with their last state, across sessions. |
| Claude to read it | "What's the hue set to?" | Claude reads the state, including your edits. |
| Claude to change it | "Set the hue to 40 and lock it." | The open interface updates in place. |
| To act on it | Press one of its buttons. | The button's message and the state reach Claude. It starts Claude's next turn. |
| It changed | "Add a Reset button." | Claude shows the new panel in the same window; fields that remain keep their values. |
| It gone | "Close the panel." / "Delete the `traits` panel." | The window closes; a deleted interface is removed with its state. |

- **The window** opens when Claude shows an interface, sized to it, and is reused for later changes. It
  survives a session reload, and closes itself two minutes after its session ends.
- **A button press starts a turn.** Claude does not wait or poll in the meantime; the press arrives as a
  message from the popui plugin with the state attached.
- **A component is checked before you see it.** When the builder saves one, the server renders it once in a
  headless browser and returns any render error to the builder.

### A panel spec

```json
{ "name": "tone",
  "panel": { "title": "Tone",
    "fields": [ { "key": "hue", "type": "slider", "max": 360, "value": 210 },
                { "key": "mode", "type": "select", "options": ["warm", "cool"] },
                { "key": "locked", "type": "toggle" } ],
    "actions": [ { "label": "Apply", "message": "Apply this tone." } ] } }
```

Field types are `slider`, `number`, `toggle`, `select`, `text` and `color`. The state of this panel is
`{ "hue": 210, "mode": "warm", "locked": false }`. `examples/` holds two written components.

That spec with a `color` field added, as its window shows it:

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/panel-dark.png">
  <img src="docs/images/panel-light.png" alt="The Tone panel: a hue slider, a mode select, a locked toggle, an accent colour and an Apply button" width="400">
</picture>

## Tools

| Tool | Does |
|---|---|
| `popui_show` | Shows an interface in a window, from a `panel` spec or the name of a saved one. `close` closes the window. |
| `popui_save` | Compiles and saves a TSX component under a name, and renders it once out of sight to report a failure. Displays nothing. |
| `popui_get` | Reads the state, including the user's edits and any uncollected button presses; `since` answers `unchanged` when nothing moved. Without a name, lists saved interfaces. |
| `popui_set` | Merges a `patch` into the state, or replaces it; an open view updates in place. `delete` removes the interface. |

## What it costs the session

An interface is only worth showing if it is cheaper than the typing it replaces, so the design counts tokens:

- **Four tool definitions, about 650 tokens,** are all a session carries until it uses PopUI. How to use it
  lives in two skills that load on demand: `popui` for the session, `popui-component` for whoever writes a
  component.
- **A panel spec is about a hundred tokens.** A component is one to three thousand, so the `popui` skill
  sends that work to a subagent (`popui-builder`), and its source never enters the session.
- **State travels as little as possible.** `popui_get` answers `unchanged` to a `since` revision,
  `popui_set` takes a `patch`, and a button press carries the state with it.
- **A component's errors go to the model.** A syntax error is the result of `popui_save`. So is a render
  failure where Chrome, Edge, Brave or Chromium is installed. Elsewhere it appears in `popui_get`.

## Settings

| Variable | Effect |
|---|---|
| `POPUI_HOME` | Where interfaces and their state are stored. Default `~/.popui`. |
| `POPUI_BROWSER` | `default` opens windows as tabs in the default browser. `none` opens nothing and skips the render check; the window's address is in the tool result. |

## How it works

A stdio server holds each interface's compiled component and state. One page, the **view**, contains React,
Tailwind and lucide icons; it receives the component a call names and runs it.

```mermaid
flowchart LR
  subgraph session["Claude Code session"]
    model["Claude"]
    module["plugin module<br/>hooks/register.ts"]
  end
  subgraph server["PopUI server (stdio)"]
    tools["popui_show · save · get · set"]
    store[("store<br/>~/.popui")]
    http["loopback HTTP<br/>127.0.0.1/&lt;token&gt;"]
  end
  subgraph window["Window"]
    host["host page"]
    view["view (sandboxed frame)<br/>React · Tailwind · component"]
  end
  model -- "tool calls" --> tools
  tools <--> store
  store <--> http
  http -- "component, state" --> host
  host <--> view
  view -- "edits, presses" --> host
  host -- "POST /sync" --> http
  http -- "press" --> module
  module -- "prompt" --> model
```

- **Components compile on the server.** The view's content security policy forbids `eval`, so the server
  turns TSX into plain JavaScript and the view runs it as an inline script, which the policy allows.
- **The view polls for the model's edits.** A page can call its server and not the reverse, so the view
  holds one request open and the server answers it when the state changes.
- **The view has no network.** A component imports only `react`, `lucide-react` and `popui`.
- **A window is a small host.** It is a page on a loopback address with a random token in its path, framing
  the view in a sandboxed frame under a content security policy with no network access. The address
  is kept in `~/.popui/window.json`, which is how a window finds its server again after a reload.
- **A press is carried by a plugin module** (`hooks/register.ts`). It listens to the server on the window's
  address and submits the button's message, with the state, as a prompt.
- **A component never runs in the server.** The render check uses a headless browser, in the same sandboxed
  frame a user's view gets.

A press, from the button to Claude's next turn:

```mermaid
sequenceDiagram
  actor User
  participant View as Window
  participant Server as PopUI server
  participant Module as Plugin module
  participant Claude
  Claude->>Server: popui_show
  Server-->>View: opens the window
  Server-->>Claude: shown, with the window's address
  Note over Claude: turn ends
  Module->>Server: waits on the address
  User->>View: edits fields
  View->>Server: state
  User->>View: presses Apply
  View->>Server: message and state
  Server-->>Module: press
  Module->>Claude: prompt (message, state)
  Note over Claude: next turn starts
  Claude->>Server: popui_set
  Server-->>View: updates in place
```

A session started without the plugin's module can wait on a window with a background command that exits on a
press:

```sh
node dist/server.js wait <window address>   # prints {"messages":[…],"revision":…,"state":…}
```

## Develop

```sh
npm install
npm run check            # type-check, build, test
claude --plugin-dir .    # a session with the plugin loaded from this checkout
npm run release:plugin   # commit HEAD plus its built dist/ to the `plugin` branch
npm run screenshots      # re-render docs/images/ from the built view
```

`main` carries source only; `dist/` is ignored. The marketplace entry installs from the **`plugin`** branch,
where each commit is a release: the source commit's tree with the built `dist/` added. `release:plugin`
writes that commit without touching the working tree, and `git push origin plugin` publishes it.

## Sponsorship

[Sponsor me](https://github.com/sponsors/kelnishi) or
[connect on LinkedIn](https://www.linkedin.com/in/kelnishi) if you would like to collaborate.
