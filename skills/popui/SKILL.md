---
name: popui
description: Show the user an interactive interface inline in the chat whose state you both read and change — a control panel, picker, form, layout or game board. Use when the user would otherwise type values they could adjust, or asks for a UI, panel, widget or board.
---

# PopUI

An interface is a set of controls plus one JSON **state**. The user edits the state through the controls;
you read it with `popui_get` and change it with `popui_set`. Pick the cheapest of three ways to make one.

## 1. A panel spec — for labelled controls

Sliders, numbers, toggles, selects, text and colour fields need no component. Pass a spec to `popui_show`:

```json
{ "name": "tone",
  "panel": { "title": "Tone",
    "fields": [ { "key": "hue", "type": "slider", "max": 360, "value": 210 },
                { "key": "mode", "type": "select", "options": ["warm", "cool"] },
                { "key": "locked", "type": "toggle" } ],
    "actions": [ { "label": "Apply", "message": "Apply this tone." } ] } }
```

The state is `{ "hue": 210, "mode": "warm", "locked": false }`. Each action is a button that sends its
`message` to you (see Hearing a button).

## 2. A saved interface — by name

`popui_get` with no arguments lists saved interfaces. They persist across sessions, so show one again with
`popui_show` and its name instead of rebuilding it.

## 3. A component — for anything a panel cannot draw

A board, a canvas, a custom layout. Its source runs to thousands of tokens that you never need again once it
is saved, so do not write it in this session:

1. Decide the state shape and initial values, since you will read and set them by these names.
2. Brief the `popui-builder` agent, or where it is absent a general subagent told to read the
   `popui-component` skill: the name, the purpose in a sentence, the state shape, the control each field
   needs, and which actions post a chat message. It calls `popui_save` and replies in one line.
3. Call `popui_show` with the name.

Only where the host has no subagents, read `popui-component` and call `popui_save` yourself.

## Keeping state traffic small

- A host that supports model-context updates puts the user's latest state (or, for a large one, the keys
  they changed) in your context with their next message. Look there before calling `popui_get`.
- `popui_get` takes `since`, the last revision you saw, and answers `unchanged` when nothing moved.
- `popui_set` takes `patch` to merge top-level keys. Send `state` only to replace everything.
- `popui_show` with `close: true` closes an interface's window. An inline panel cannot be closed.
- Use `popui_set` while the interface is on screen. A second `popui_show` adds another copy to a chat; a
  window is reused.
- To change a panel's fields or buttons, call `popui_show` with the new `panel`. Fields that remain keep
  their values.
- `popui_set` with `delete: true` deletes a saved interface.
- A message arriving from the interface carries the user's intent; the state travels separately.

## When something is wrong

- `popui_save` returns syntax errors and forbidden imports. Pass them to the builder.
- `popui_save` renders a component once out of sight where it can, and says `It renders` or returns the
  error. After `Not rendered yet`, check once after showing: `popui_get` with `since` set to the revision
  `popui_show` gave answers `unchanged` when the render was clean.
- A component that compiles can fail when it renders. `popui_get` reports that as `renderError`; have the
  builder save a fix under the same name, and open views take the new build.
## Hearing a button

How a button's message reaches you depends on the host. `popui_show` says which applies.

- **Claude Code:** the press arrives as a message that starts your next turn. End your turn; do not wait.
- **A shell but no such message:** run the `wait` command `popui_show` names as a background command.
- **A chat host:** call `popui_wait` after showing an interface that has buttons, and tell the user you are
  waiting. If it returns `no button pressed`, stop waiting and say so. A press nobody waited for is not
  lost: the next `popui_get` returns it under `messages`. Nothing is ever posted to the chat.

## In a host that draws no panel

A terminal or a coding session cannot draw the interface, so `popui_show` opens it in a browser window:
by itself when no panel connects within a few seconds, or at once with `window: true`. State works the same.

A window's buttons cannot reach the chat, so wait for them as above. Do not poll `popui_get`.
