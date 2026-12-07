import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as http from "node:http";
import * as os from "node:os";
import * as path from "node:path";
import { after, test } from "node:test";
import { compile } from "../src/server/compile.ts";
import { Popout } from "../src/server/popout.ts";
import { Store } from "../src/server/store.ts";

const SOURCE = `export default () => <i />;`;
const store = new Store(fs.mkdtempSync(path.join(os.tmpdir(), "popui-test-")));
const compiled = compile(SOURCE);
assert.ok(compiled.ok);
store.put("panel", SOURCE, compiled.code);

const opened: string[] = [];
const popout = new Popout({
  store,
  viewHtml: "<!-- view -->",
  hostHtml: "<!-- host -->",
  open: (url) => opened.push(url),
});
after(() => popout.close());

const post = (url: string, body: unknown) =>
  fetch(url, { method: "POST", body: JSON.stringify(body) });

test("show opens a loopback address that serves the host page and the view", async () => {
  const url = await popout.show("panel");
  assert.deepEqual(opened, [url]);
  assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/[0-9a-f]{32}\/i\/panel$/);
  assert.equal(await (await fetch(url)).text(), "<!-- host -->");

  const view = await fetch(url.replace("/i/panel", "/view"));
  assert.equal(await view.text(), "<!-- view -->");
  assert.match(view.headers.get("content-security-policy") ?? "", /connect-src 'none'/);
});

test("the view's sync and a button's message reach the store", async () => {
  const base = (await popout.url("panel")).replace("/i/panel", "");
  const reply = (await (
    await post(`${base}/sync`, { name: "panel", instance: "w1" })
  ).json()) as { build: string; code?: string };
  assert.ok(reply.code, "a view with no build is sent the component");

  await post(`${base}/sync`, { name: "panel", instance: "w1", build: reply.build, push: true, state: { n: 1 } });
  assert.deepEqual(store.get("panel")?.state, { n: 1 });

  const waiting = store.takeMessages("panel", 5_000);
  await post(`${base}/sync`, { name: "panel", instance: "w1", build: reply.build, message: "Apply." });
  assert.deepEqual(await waiting, ["Apply."]);
  assert.deepEqual(await store.takeMessages("panel"), [], "a message is delivered once");
});

test("a wrong token or a foreign Host header is refused", async () => {
  const url = new URL(await popout.url("panel"));
  assert.equal((await fetch(`${url.origin}/${"0".repeat(32)}/i/panel`)).status, 404);

  const status = await new Promise<number>((resolve, reject) => {
    http
      .get({ host: "127.0.0.1", port: url.port, path: url.pathname, headers: { host: "evil.example" } }, (res) => {
        res.resume();
        resolve(res.statusCode ?? 0);
      })
      .on("error", reject);
  });
  assert.equal(status, 403);
});

test("an open window is reused, and closes when asked", async () => {
  const url = await popout.url("panel");
  const before = opened.length;
  const stream = await fetch(url.replace("/i/panel", "/events/panel"));
  const reader = stream.body!.getReader();
  await reader.read();
  assert.equal(popout.isOpen("panel"), true);

  await popout.show("panel");
  assert.equal(opened.length, before, "showing again opens no second window");

  assert.equal(popout.closeWindow("panel"), true);
  const { value } = await reader.read();
  assert.match(new TextDecoder().decode(value), /event: close/);
  await reader.cancel();
});

test("a restarted server takes the same address, so an open window finds it again", async () => {
  const first = await popout.url("panel");
  popout.close();
  const second = new Popout({ store, viewHtml: "", hostHtml: "", open: () => {} });
  after(() => second.close());
  assert.equal(await second.url("panel"), first);
});
