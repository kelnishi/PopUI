import React from "react";

export interface PanelField {
  key: string;
  type: "slider" | "number" | "toggle" | "select" | "text" | "color";
  label?: string;
  value?: unknown;
  min?: number;
  max?: number;
  step?: number;
  options?: string[];
}

export interface PanelSpec {
  title?: string;
  fields: PanelField[];
  actions?: { label: string; message: string }[];
}

type State = Record<string, unknown>;
type UseSharedState = <T>(initial: T) => [T, (next: T | ((prev: T) => T)) => void];

function initialValue(field: PanelField): unknown {
  if (field.value !== undefined) return field.value;
  switch (field.type) {
    case "slider":
    case "number":
      return field.min ?? 0;
    case "toggle":
      return false;
    case "select":
      return field.options?.[0] ?? "";
    case "color":
      return "#3b82f6";
    default:
      return "";
  }
}

const input =
  "rounded-md border border-gray-300 dark:border-gray-600 bg-transparent px-2 py-1 text-sm";

function Control({ field, value, set }: { field: PanelField; value: unknown; set: (v: unknown) => void }) {
  switch (field.type) {
    case "slider":
      return (
        <div className="flex items-center gap-3">
          <input
            type="range"
            className="w-44 accent-blue-600"
            min={field.min ?? 0}
            max={field.max ?? 100}
            step={field.step ?? 1}
            value={Number(value) || 0}
            onChange={(e) => set(Number(e.target.value))}
          />
          <span className="w-12 text-right text-sm tabular-nums">{String(value)}</span>
        </div>
      );
    case "number":
      return (
        <input
          type="number"
          className={`${input} w-28`}
          min={field.min}
          max={field.max}
          step={field.step}
          value={Number(value) || 0}
          onChange={(e) => set(Number(e.target.value))}
        />
      );
    case "toggle":
      return (
        <input
          type="checkbox"
          className="h-4 w-4 accent-blue-600"
          checked={Boolean(value)}
          onChange={(e) => set(e.target.checked)}
        />
      );
    case "select":
      return (
        <select className={input} value={String(value)} onChange={(e) => set(e.target.value)}>
          {(field.options ?? []).map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
      );
    case "color":
      return (
        <div className="flex items-center gap-2">
          <input
            type="color"
            className="h-7 w-10 cursor-pointer bg-transparent"
            value={String(value)}
            onChange={(e) => set(e.target.value)}
          />
          <span className="text-sm tabular-nums">{String(value)}</span>
        </div>
      );
    default:
      return (
        <input
          type="text"
          className={`${input} w-56`}
          value={String(value ?? "")}
          onChange={(e) => set(e.target.value)}
        />
      );
  }
}

/** Builds the Panel component around the view's shared-state hook and message sender. */
export function createPanel(useSharedState: UseSharedState, sendMessage: (text: string) => unknown) {
  return function Panel({ spec }: { spec: PanelSpec }) {
    const [state, setState] = useSharedState<State>(
      Object.fromEntries(spec.fields.map((field) => [field.key, initialValue(field)])),
    );
    const values: State = state && typeof state === "object" ? state : {};

    return (
      <div className="max-w-md space-y-3 p-4">
        {spec.title && <div className="text-base font-semibold">{spec.title}</div>}
        {spec.fields.map((field) => (
          <label key={field.key} className="flex items-center justify-between gap-4">
            <span className="text-sm">{field.label ?? field.key}</span>
            <Control
              field={field}
              value={values[field.key] ?? initialValue(field)}
              set={(value) => setState((prev) => ({ ...prev, [field.key]: value }))}
            />
          </label>
        ))}
        {spec.actions && spec.actions.length > 0 && (
          <div className="flex flex-wrap gap-2 pt-1">
            {spec.actions.map((action) => (
              <button
                key={action.label}
                className="rounded-md bg-blue-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-blue-700"
                onClick={() => void sendMessage(action.message)}
              >
                {action.label}
              </button>
            ))}
          </div>
        )}
      </div>
    );
  };
}
