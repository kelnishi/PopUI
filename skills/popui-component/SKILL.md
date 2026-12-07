---
name: popui-component
description: The contract for writing a PopUI interface component — the TSX passed to popui_save. Read before authoring or fixing one. Covers the shared-state hook, sending chat messages, allowed imports, styling and the sandbox's limits.
---

# Writing a PopUI component

A component is one TSX module with a default-exported React component. `popui_save` compiles it; a view
renders it inline in the chat, in a sandboxed frame.

```tsx
import { useSharedState, sendMessage } from "popui";
import { Check } from "lucide-react";

export default function Thermostat() {
  const [state, setState] = useSharedState({ target: 21, mode: "heat" });

  return (
    <div className="max-w-md p-4 space-y-4">
      <div className="text-3xl font-semibold tabular-nums">{state.target}°</div>
      <input
        type="range" min={10} max={30} value={state.target} className="w-full"
        onChange={(e) => setState({ ...state, target: Number(e.target.value) })}
      />
      <div className="flex gap-2">
        {["heat", "cool", "off"].map((mode) => (
          <button
            key={mode}
            onClick={() => setState({ ...state, mode })}
            className={`px-3 py-1 rounded border ${
              state.mode === mode ? "bg-blue-600 text-white border-blue-600" : "border-gray-300 dark:border-gray-600"
            }`}
          >
            {mode}
          </button>
        ))}
      </div>
      <button
        onClick={() => sendMessage("Thermostat settings confirmed.")}
        className="flex items-center gap-1 px-3 py-1.5 rounded bg-blue-600 text-white"
      >
        <Check size={16} /> Confirm
      </button>
    </div>
  );
}
```

## Shared state

`useSharedState(initial)` works like `useState` and holds the one JSON value the user and the model both
edit. The model reads it with `popui_get` and replaces it with `popui_set`, so:

- Call it **once**. A second call returns the same value, not a second one.
- Put in it everything the model may want to read or change. Use the shape the brief gives, exactly.
- Keep it small and flat. The model pays for it in tokens on every read, and patches it by top-level key:
  store choices and values, never derived data, history or anything the component can recompute.
- Keep it JSON: no functions, dates, Maps or class instances.
- Render from `state` on every render. The model can replace it at any time, so never copy it into
  `useState` or assume a field kept its last value.
- Keep purely visual state — hover, an open menu, an unsubmitted text draft — in `useState`.

`Panel` from `"popui"` renders a control-panel spec (`<Panel spec={{ fields: [...] }} />`, the format in the
`popui` skill) and calls `useSharedState` itself, so a component uses either `Panel` or its own hook.

## Messages

`sendMessage(text)` sends a message to the model; it does not appear in the chat. Call it from a commit action (Confirm, Submit, End
turn), never on every change. The state reaches the model separately, so the text says what happened and
does not serialize the state.

## Limits

| | |
|---|---|
| Imports | `react`, `lucide-react`, `popui` only. `React` is in scope without an import. |
| Network | None: no `fetch`, no remote images, fonts, scripts or iframes. Draw with SVG, CSS or emoji. |
| Storage | No `localStorage` or cookies. Shared state is the only thing that persists. |
| Code | No `eval` or `new Function`. |
| Size | 256 KB of source. |

## Styling

- Tailwind utility classes, including arbitrary values (`w-[340px]`). `dark:` variants follow the host's
  theme, so give colours both forms; the frame's background is the chat's own.
- Size the root for a chat column — `max-w-md` to `max-w-2xl` — and let its height follow the content. Avoid
  `h-screen`, `min-h-screen` and fixed heights. The same component is shown in a chat and in a window that
  fits itself to the content, so nothing may size from the viewport.
- Match the control to the data: a slider for a range, a toggle for a boolean, a button group or select for
  an enumeration, a text field only for free text.
- Icons come from `lucide-react` (`<Check size={16} />`) or emoji.

## Before saving

Check that every field of the brief's state shape is both displayed and editable where it should be, and
that a state set from outside — any valid value for each field — renders without throwing. Then call
`popui_save` with the name from the brief. Fix what it reports and save again.
