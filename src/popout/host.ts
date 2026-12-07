// The page behind a pop-out window: it frames the view and plays the host's
// part of MCP Apps, relaying the view's calls to the PopUI server over HTTP.
import { AppBridge, PostMessageTransport } from "@modelcontextprotocol/ext-apps/app-bridge";

const [, token, , encodedName] = location.pathname.split("/");
const name = decodeURIComponent(encodedName ?? "");
const base = `/${token}`;
document.title = `${name} — PopUI`;

const dark = matchMedia("(prefers-color-scheme: dark)");
const theme = () => (dark.matches ? "dark" : "light");

async function post(route: string, body: unknown): Promise<any> {
  const response = await fetch(`${base}/${route}`, { method: "POST", body: JSON.stringify(body) });
  if (!response.ok) throw new Error(`PopUI server answered ${response.status}`);
  return response.json();
}

const iframe = document.getElementById("view") as HTMLIFrameElement;
const status = document.getElementById("status")!;
// No allow-same-origin: the view gets an opaque origin, as it does in a chat host.
iframe.setAttribute("sandbox", "allow-scripts");
iframe.src = `${base}/view`;

const bridge = new AppBridge(
  null,
  { name: "popui-window", version: "0" },
  { serverTools: {}, logging: {}, message: { text: {} } },
  { hostContext: { theme: theme(), displayMode: "inline", platform: "desktop" } },
);

bridge.oncalltool = async (params) => {
  try {
    const reply = await post("sync", params.arguments);
    status.textContent = "";
    return { content: [{ type: "text", text: "ok" }], structuredContent: reply };
  } catch (error) {
    status.textContent = "Disconnected from PopUI. The session that opened this window has ended.";
    return { content: [{ type: "text", text: String(error) }], isError: true };
  }
};

// A window has no chat to post into, so a message waits on the server for the
// session to collect with popui_wait or popui_get.
bridge.onmessage = async (params) => {
  const text = params.content.map((block) => (block.type === "text" ? block.text : "")).join("\n");
  await post("message", { name, text });
  status.textContent = "Sent to the session.";
  setTimeout(() => (status.textContent = ""), 2500);
  return {};
};

bridge.onsizechange = ({ height }) => {
  if (!height) return;
  iframe.style.height = `${height}px`;
  // In a window of its own (a browser's --app mode) the window fits the
  // interface. A tab ignores the call.
  const frame = window.outerHeight - window.innerHeight;
  window.resizeTo(window.outerWidth, Math.min(height + 60 + frame, screen.availHeight));
};

bridge.oninitialized = () => {
  void bridge.sendToolInput({ arguments: { name } });
  // An empty result makes the view fetch the component by name.
  void bridge.sendToolResult({ content: [] });
};

dark.addEventListener("change", () => void bridge.sendHostContextChange({ theme: theme() }));

void bridge.connect(new PostMessageTransport(iframe.contentWindow!, iframe.contentWindow!));

// The stream tells the server this window exists, and carries its request to close.
const events = new EventSource(`${base}/events/${encodeURIComponent(name)}`);
events.addEventListener("close", () => {
  events.close();
  window.close();
  // A tab the user opened by hand cannot close itself.
  iframe.remove();
  status.textContent = "Closed by the session. This tab can be closed.";
});
