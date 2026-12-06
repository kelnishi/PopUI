import assert from "node:assert/strict";
import * as fs from "node:fs";
import { test } from "node:test";
import { compile } from "../src/server/compile.ts";

test("compiles a component to a CommonJS body with a default export", () => {
  const result = compile(
    `import { useSharedState } from "popui";
     export default function A() { const [s] = useSharedState<{ n: number }>({ n: 1 }); return <b>{s.n}</b>; }`,
  );
  assert.ok(result.ok);
  assert.match(result.code, /exports\.\s*default\s*=/);
  assert.match(result.code, /require\('popui'\)/);
  assert.doesNotMatch(result.code, /<b>/);
});

test("reports a syntax error with its line", () => {
  const result = compile(`export default function A() {\n  return <div>\n}`);
  assert.ok(!result.ok);
  assert.match(result.error, /Syntax error/);
  assert.match(result.error, />\s+3 \|/);
});

test("rejects an import the view cannot supply", () => {
  const result = compile(`import x from "lodash"; export default () => <i>{x}</i>;`);
  assert.ok(!result.ok);
  assert.match(result.error, /"lodash"/);
});

test("rejects a module with no default export", () => {
  const result = compile(`export const A = () => <i />;`);
  assert.ok(!result.ok);
  assert.match(result.error, /default export/);
});

test("the shipped examples compile", () => {
  for (const file of fs.readdirSync("examples").filter((f) => f.endsWith(".tsx"))) {
    const result = compile(fs.readFileSync(`examples/${file}`, "utf8"));
    assert.ok(result.ok, `${file}: ${result.ok ? "" : result.error}`);
  }
});
