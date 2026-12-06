import { z } from "zod";

/**
 * A control panel described as data. Most interfaces are a handful of labelled
 * controls, and a spec for one costs the model a small fraction of the tokens
 * a component does.
 */
export const panelSchema = z
  .object({
    title: z.string().optional(),
    fields: z.array(
      z.object({
        key: z.string().describe("State key."),
        type: z.enum(["slider", "number", "toggle", "select", "text", "color"]),
        label: z.string().optional(),
        value: z.unknown().optional().describe("Initial value."),
        min: z.number().optional(),
        max: z.number().optional(),
        step: z.number().optional(),
        options: z.array(z.string()).optional().describe("For select."),
      }),
    ),
    actions: z
      .array(z.object({ label: z.string(), message: z.string() }))
      .optional()
      .describe("Buttons; each posts `message` to the chat as the user."),
  })
  .describe("Control-panel spec. State is an object keyed by each field's key.");

export type PanelSpec = z.infer<typeof panelSchema>;

/**
 * A panel is stored as an ordinary component that renders the view's built-in
 * Panel, so it shares the save, sync and persistence paths of a written one.
 */
export function panelSource(spec: PanelSpec): string {
  return (
    `import { Panel } from "popui";\n` +
    `const spec = ${JSON.stringify(spec, null, 2)};\n` +
    `export default function PanelInterface() {\n  return <Panel spec={spec} />;\n}\n`
  );
}
