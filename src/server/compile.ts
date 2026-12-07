import { createHash } from "node:crypto";
import { transform } from "sucrase";

/** Modules a component may import. The view supplies each one at run time. */
export const MODULES = ["react", "lucide-react", "popui"] as const;

export const MAX_SOURCE_BYTES = 256 * 1024;

export type CompileResult =
  | { ok: true; code: string; build: string }
  | { ok: false; error: string };

/** A short content hash: views compare it to tell whether they hold the current component. */
export function buildId(source: string): string {
  return createHash("sha256").update(source).digest("hex").slice(0, 12);
}

/**
 * Compiles a TSX module to a CommonJS function body.
 *
 * Compilation happens here instead of in the view for two reasons: the view's
 * sandbox forbids `eval`, and a syntax error found here goes back to the model
 * as the tool result while it can still fix the component.
 */
export function compile(source: string): CompileResult {
  if (Buffer.byteLength(source, "utf8") > MAX_SOURCE_BYTES) {
    return { ok: false, error: `tsx is larger than ${MAX_SOURCE_BYTES / 1024} KB.` };
  }

  let code: string;
  try {
    code = transform(source, {
      transforms: ["typescript", "jsx", "imports"],
      jsxRuntime: "classic",
      production: true,
      filePath: "component.tsx",
    }).code;
  } catch (err) {
    return { ok: false, error: describeSyntaxError(err, source) };
  }

  const unknown = new Set<string>();
  for (const match of code.matchAll(/\brequire\(\s*(['"])([^'"]+)\1\s*\)/g)) {
    const name = match[2]!;
    if (!(MODULES as readonly string[]).includes(name)) unknown.add(name);
  }
  if (unknown.size > 0) {
    const names = [...unknown].map((n) => `"${n}"`).join(", ");
    return {
      ok: false,
      error: `Cannot import ${names}. A component may import only: ${MODULES.join(", ")}.`,
    };
  }

  if (!/\bexports\.\s*default\s*=/.test(code)) {
    return { ok: false, error: "The component must be the module's default export." };
  }

  return { ok: true, code, build: buildId(source) };
}

function describeSyntaxError(err: unknown, source: string): string {
  const message = err instanceof Error ? err.message : String(err);
  const loc = (err as { loc?: { line?: number; column?: number } } | null)?.loc;
  if (!loc?.line) return `Syntax error: ${message}`;

  const lines = source.split("\n");
  const first = Math.max(1, loc.line - 1);
  const last = Math.min(lines.length, loc.line + 1);
  const excerpt: string[] = [];
  for (let n = first; n <= last; n++) {
    excerpt.push(`${n === loc.line ? ">" : " "} ${String(n).padStart(4)} | ${lines[n - 1]}`);
  }
  return `Syntax error: ${message}\n${excerpt.join("\n")}`;
}
