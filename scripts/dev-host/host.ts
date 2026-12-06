import { AppBridge, PostMessageTransport } from "@modelcontextprotocol/ext-apps/app-bridge";

const $ = (id: string) => document.getElementById(id)!;
let theme: "light" | "dark" = "light";
const bridges: AppBridge[] = [];

function log(label: string, value: unknown) {
  const pre = document.createElement("pre");
  pre.textContent = `${label}\n${typeof value === "string" ? value : JSON.stringify(value)}`;
  $("log").prepend(pre);
}

async function callTool(params: { name: string; arguments?: Record<string, unknown> }) {
  const response = await fetch("/call", { method: "POST", body: JSON.stringify(params) });
  return response.json();
}

/** Frames a view for one popui_show call and bridges it to the server. */
function frame(args: Record<string, unknown>, result: any) {
  const iframe = document.createElement("iframe");
  // No allow-same-origin: the view gets an opaque origin, as in a real host.
  iframe.setAttribute("sandbox", "allow-scripts");
  iframe.src = "/view";
  $("right").prepend(iframe);

  const bridge = new AppBridge(
    null,
    { name: "popui-dev-host", version: "0" },
    { serverTools: {}, logging: {}, message: { text: {} }, updateModelContext: { text: {} } },
    { hostContext: { theme, displayMode: "inline" } },
  );
  bridge.oncalltool = async (params) => {
    if (!params.arguments?.wait) log(`view → ${params.name}`, params.arguments);
    return callTool(params as any);
  };
  bridge.onmessage = async (params) => {
    log("ui/message (posted to chat as the user)", params.content);
    return {};
  };
  bridge.onupdatemodelcontext = async (params) => {
    log("ui/update-model-context", params.content);
    return {};
  };
  bridge.onsizechange = ({ height }) => {
    if (height) iframe.style.height = `${height}px`;
  };
  bridge.oninitialized = () => {
    void bridge.sendToolInput({ arguments: args });
    void bridge.sendToolResult(result);
  };
  bridges.push(bridge);
  void bridge.connect(new PostMessageTransport(iframe.contentWindow!, iframe.contentWindow!));
}

$("call").addEventListener("click", async () => {
  const name = ($("tool") as HTMLSelectElement).value;
  let args: Record<string, unknown>;
  try {
    args = JSON.parse(($("args") as HTMLTextAreaElement).value);
  } catch (error) {
    return log("invalid JSON", String(error));
  }
  const result = await callTool({ name, arguments: args });
  // What the model sees: content only, never _meta.
  log(`model ← ${name}${result.isError ? " (error)" : ""}`, result.content ?? result);
  if (name === "popui_show" && !result.isError) frame(args, result);
});

$("theme").addEventListener("click", () => {
  theme = theme === "light" ? "dark" : "light";
  document.body.style.background = theme === "dark" ? "#1f1f1f" : "";
  document.body.style.color = theme === "dark" ? "#eee" : "";
  for (const bridge of bridges) void bridge.sendHostContextChange({ theme });
});
