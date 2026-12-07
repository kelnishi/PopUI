import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";
import { compile } from "../src/server/compile.ts";
import { MODEL, Store, slug } from "../src/server/store.ts";

const home = () => fs.mkdtempSync(path.join(os.tmpdir(), "popui-test-"));
const SOURCE = `export default () => <i />;`;
const code = (source: string) => {
  const result = compile(source);
  assert.ok(result.ok);
  return result.code;
};

test("slug keeps names inside the interfaces directory", () => {
  assert.equal(slug("../../etc/passwd"), "etc-passwd");
  assert.equal(slug("Color Picker"), "Color-Picker");
  assert.equal(slug("///"), "");
});

test("state and revision survive a restart", () => {
  const dir = home();
  const first = new Store(dir);
  first.put("panel", SOURCE, code(SOURCE));
  first.setState("panel", { n: 2 }, "view-1");

  const second = new Store(dir);
  const entry = second.get("panel");
  assert.deepEqual(entry?.state, { n: 2 });
  assert.equal(entry?.revision, 2);
  assert.deepEqual(second.list(), ["panel"]);
});

test("a changed source discards the state; the same source keeps it", () => {
  const store = new Store(home());
  store.put("panel", SOURCE, code(SOURCE));
  store.setState("panel", { n: 2 }, MODEL);
  assert.deepEqual(store.put("panel", SOURCE, code(SOURCE)).state, { n: 2 });

  const changed = `export default () => <b />;`;
  const entry = store.put("panel", changed, code(changed));
  assert.equal(entry.state, undefined);
  assert.equal(entry.revision, 3);
});

test("wait returns at once when the caller is behind, and wakes on a change", async () => {
  const store = new Store(home());
  const entry = store.put("panel", SOURCE, code(SOURCE));

  const behind = await store.wait("panel", { build: entry.build, revision: 0 }, 5_000);
  assert.equal(behind?.revision, 1);

  const waiting = store.wait("panel", { build: entry.build, revision: 1 }, 5_000);
  store.setState("panel", { n: 9 }, MODEL);
  const woken = await waiting;
  assert.deepEqual(woken?.state, { n: 9 });
  assert.equal(woken?.writer, MODEL);
});

test("wait gives up after its timeout", async () => {
  const store = new Store(home());
  const entry = store.put("panel", SOURCE, code(SOURCE));
  const same = await store.wait("panel", { build: entry.build, revision: 1 }, 20);
  assert.equal(same?.revision, 1);
});
