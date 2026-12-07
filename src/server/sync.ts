import { Store, slug, type Entry } from "./store.ts";

/** How long a view's sync call is held open waiting for a change. */
const SYNC_HOLD_MS = 25_000;

export interface SyncArgs {
  name: string;
  instance: string;
  build?: string;
  revision?: number;
  push?: boolean;
  state?: unknown;
  error?: string | null;
  wait?: boolean;
  /** A button's message, offered to a session waiting in popui_wait. */
  message?: string;
}

/** What a view needs to render an entry. The code is sent only when the view lacks it. */
export function payload(entry: Entry, withCode: boolean): Record<string, unknown> {
  const out: Record<string, unknown> = {
    name: entry.name,
    build: entry.build,
    revision: entry.revision,
    writer: entry.writer,
    hasState: entry.state !== undefined,
  };
  if (entry.state !== undefined) out.state = entry.state;
  if (withCode) out.code = entry.code;
  return out;
}

/**
 * One exchange between a view and the store: the view reports what it has (its
 * state, a render error) and waits for what it lacks. Views in a host reach it
 * through the popui_sync tool, views in a pop-out window over HTTP.
 */
export async function sync(
  store: Store,
  args: SyncArgs,
): Promise<Record<string, unknown> | undefined> {
  const name = slug(args.name);
  let entry = store.get(name);
  if (!entry) return undefined;
  store.touch(name, args.instance);

  if (args.error !== undefined) {
    store.setError(name, args.error);
    if (args.build) store.recordRender(name, args.build, args.error);
  }
  if (args.message !== undefined) {
    return { ...payload(entry, false), delivered: store.deliver(name, args.message) };
  }
  // A push from a view holding an older component describes a state the
  // current component may not accept, so it is dropped.
  if (args.push && args.build === entry.build) {
    entry = store.setState(name, args.state, args.instance) ?? entry;
  } else if (args.wait) {
    entry =
      (await store.wait(name, { build: args.build, revision: args.revision }, SYNC_HOLD_MS)) ??
      entry;
    store.touch(name, args.instance);
  }
  return payload(entry, entry.build !== args.build);
}
