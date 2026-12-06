// Drives the built server over stdio, as a host would.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, before, test } from "node:test";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";

const UI = "io.modelcontextprotocol/ui";
const MIME = "text/html;profile=mcp-app";
const COUNTER = `import { useSharedState } from "popui";
export default function Counter() {
  const [state, setState] = useSharedState({ count: 0 });
  return <button onClick={() => setState({ count: state.count + 1 })}>{state.count}</button>;
}`;

let client: Client;

const text = (result: any): string => result.content.map((block: any) => block.text).join("\n");
const call = (name: string, args: Record<string, unknown> = {}): Promise<any> =>
  client.callTool({ name, arguments: args });

before(async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "popui-test-"));
  client = new Client(
    { name: "test-host", version: "0" },
    { capabilities: { extensions: { [UI]: { mimeTypes: [MIME] } } } },
  );
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: ["dist/server.js"],
      env: { ...process.env, POPUI_HOME: home } as Record<string, string>,
      stderr: "inherit",
    }),
  );
});

after(() => client.close());

test("lists the tools, with the view attached to show and sync hidden from the model", async () => {
  const { tools } = await client.listTools();
  const byName = new Map(tools.map((tool) => [tool.name, tool]));
  assert.deepEqual([...byName.keys()].sort(), [
    "popui_get",
    "popui_save",
    "popui_set",
    "popui_show",
    "popui_sync",
  ]);
  const ui = (name: string) => (byName.get(name)?._meta as any)?.ui;
  assert.equal(ui("popui_show").resourceUri, "ui://popui/view.html");
  assert.deepEqual(ui("popui_sync").visibility, ["app"]);
  assert.equal(ui("popui_save"), undefined);
});

test("serves the view as an MCP App document", async () => {
  const { contents } = await client.readResource({ uri: "ui://popui/view.html" });
  const view = contents[0] as any;
  assert.equal(view.mimeType, MIME);
  assert.match(view.text, /id="popui-root"/);
});

test("save reports a compile error and stores nothing", async () => {
  const result = await call("popui_save", { name: "broken", tsx: "export default () => <div>" });
  assert.equal(result.isError, true);
  assert.match(text(result), /Syntax error/);
  assert.equal(text(await call("popui_get")), "[]");
});

test("show refuses a name that was never saved", async () => {
  const result = await call("popui_show", { name: "missing" });
  assert.equal(result.isError, true);
  assert.match(text(result), /No interface named "missing"/);
});

test("save, show, then state moves both ways", async () => {
  assert.match(text(await call("popui_save", { name: "counter", tsx: COUNTER })), /Saved "counter"/);

  const shown = await call("popui_show", { name: "counter" });
  assert.equal(text(shown), 'Showing "counter".');
  assert.doesNotMatch(text(shown), /createElement/, "compiled code stays out of the model's text");
  const payload = shown._meta.popui;
  assert.match(payload.code, /createElement/);
  assert.equal(payload.hasState, false);

  // The view reports the component's initial state.
  const base = { name: "counter", instance: "view-1", build: payload.build };
  const pushed = await call("popui_sync", { ...base, revision: payload.revision, push: true, state: { count: 0 } });
  assert.equal(pushed.structuredContent.code, undefined, "a view that holds the build is not resent it");
  let got = JSON.parse(text(await call("popui_get", { name: "counter" })));
  assert.deepEqual(got.state, { count: 0 });
  assert.equal(got.open, undefined, "an open view is the unmarked case");

  // The model sets a state while the view waits.
  const waiting = call("popui_sync", { ...base, revision: pushed.structuredContent.revision, wait: true });
  assert.match(text(await call("popui_set", { name: "counter", patch: { count: 5 } })), /^revision \d+$/);
  const woken = (await waiting).structuredContent;
  assert.deepEqual(woken.state, { count: 5 });
  assert.equal(woken.writer, "model");

  // The user clicks; the model reads it.
  await call("popui_sync", { ...base, revision: woken.revision, push: true, state: { count: 6 } });
  got = JSON.parse(text(await call("popui_get", { name: "counter" })));
  assert.deepEqual(got.state, { count: 6 });
});

test("a view holding an old build is sent the new one, and its push is dropped", async () => {
  const before = (await call("popui_show", { name: "counter" }))._meta.popui;
  await call("popui_save", { name: "counter", tsx: COUNTER.replace("count: 0", "count: 100") });

  const reply = (
    await call("popui_sync", {
      name: "counter",
      instance: "view-1",
      build: before.build,
      revision: before.revision,
      push: true,
      state: { count: 7 },
    })
  ).structuredContent;
  assert.notEqual(reply.build, before.build);
  assert.match(reply.code, /count: 100/);
  assert.equal(reply.hasState, false);
});

test("a render error reaches popui_get and clears on the next good render", async () => {
  const build = (await call("popui_show", { name: "counter" }))._meta.popui.build;
  const base = { name: "counter", instance: "view-1", build };
  await call("popui_sync", { ...base, error: "TypeError: x is undefined" });
  assert.match(JSON.parse(text(await call("popui_get", { name: "counter" }))).renderError, /TypeError/);
  await call("popui_sync", { ...base, error: null });
  assert.equal(JSON.parse(text(await call("popui_get", { name: "counter" }))).renderError, undefined);
});

test("set accepts a state sent as a JSON string", async () => {
  await call("popui_set", { name: "counter", state: '{"count": 3}' });
  assert.deepEqual(JSON.parse(text(await call("popui_get", { name: "counter" }))).state, { count: 3 });
});

test("get with since answers unchanged until the state moves", async () => {
  const { revision } = JSON.parse(text(await call("popui_get", { name: "counter" })));
  assert.equal(text(await call("popui_get", { name: "counter", since: revision })), "unchanged");
  await call("popui_set", { name: "counter", patch: { count: 4 } });
  assert.deepEqual(JSON.parse(text(await call("popui_get", { name: "counter", since: revision }))).state, {
    count: 4,
  });
});

test("a panel spec is shown without a component being written", async () => {
  const shown = await call("popui_show", {
    name: "tone",
    panel: {
      fields: [
        { key: "hue", type: "slider", max: 360, value: 210 },
        { key: "locked", type: "toggle" },
      ],
      actions: [{ label: "Apply", message: "Apply the tone." }],
    },
  });
  assert.equal(text(shown), 'Showing "tone".');
  assert.match(shown._meta.popui.code, /Panel/);
  assert.deepEqual(JSON.parse(text(await call("popui_get"))), ["counter", "tone"]);
});

test("offers its skills to hosts that support MCP Skills", async () => {
  const { resources } = await client.listResources();
  const uris = resources.map((resource) => resource.uri).filter((uri) => uri.startsWith("skill://"));
  assert.deepEqual(uris.sort(), ["skill://popui-component/SKILL.md", "skill://popui/SKILL.md"]);
});
