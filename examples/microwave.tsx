import { useEffect } from "react";
import { useSharedState, sendMessage } from "popui";
import { DoorClosed, DoorOpen, Play, Square } from "lucide-react";

interface MicrowaveState {
  powerLevel: "Low" | "Medium" | "High";
  mode: "Cook" | "Defrost" | "Reheat";
  /** Seconds remaining, 0 to 300. Counts down while running. */
  timer: number;
  /** Degrees Fahrenheit, 100 to 500. */
  temperature: number;
  running: boolean;
  doorOpen: boolean;
}

const POWER_LEVELS: MicrowaveState["powerLevel"][] = ["Low", "Medium", "High"];
const MODES: MicrowaveState["mode"][] = ["Cook", "Defrost", "Reheat"];
const KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "Clear", "0", "Backspace"];
const MAX_TIMER = 300;

const INITIAL: MicrowaveState = {
  powerLevel: "Medium",
  mode: "Cook",
  timer: 30,
  temperature: 100,
  running: false,
  doorOpen: false,
};

function clamp(value: unknown, min: number, max: number, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) ? Math.max(min, Math.min(max, Math.round(n))) : fallback;
}

// The state can be replaced from outside with any JSON, so every render and every timer tick
// reads it through this. A microwave never runs with the door open or with no time left.
function normalize(raw: unknown): MicrowaveState {
  const s = (raw && typeof raw === "object" ? raw : {}) as Partial<MicrowaveState>;
  const timer = clamp(s.timer, 0, MAX_TIMER, INITIAL.timer);
  const doorOpen = s.doorOpen === true;
  return {
    powerLevel: POWER_LEVELS.includes(s.powerLevel as MicrowaveState["powerLevel"])
      ? (s.powerLevel as MicrowaveState["powerLevel"])
      : INITIAL.powerLevel,
    mode: MODES.includes(s.mode as MicrowaveState["mode"])
      ? (s.mode as MicrowaveState["mode"])
      : INITIAL.mode,
    timer,
    temperature: clamp(s.temperature, 100, 500, INITIAL.temperature),
    running: s.running === true && !doorOpen && timer > 0,
    doorOpen,
  };
}

function formatTime(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

const labelClass = "mb-1 text-sm font-semibold text-gray-800 dark:text-gray-200";
const selectClass =
  "p-2 rounded border border-gray-300 bg-white text-gray-900 disabled:opacity-50 " +
  "dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100";

export default function MicrowaveControlPanel() {
  const [raw, setState] = useSharedState(INITIAL);
  const state = normalize(raw);

  const update = (patch: Partial<MicrowaveState>) =>
    setState((prev: unknown) => ({ ...normalize(prev), ...patch }));

  // Countdown. Each tick reads the state as it is at that moment, so a value set from outside
  // (time added, door opened, run stopped) is counted from rather than overwritten.
  useEffect(() => {
    if (!state.running) return;
    const id = setInterval(() => {
      setState((prev: unknown) => {
        const p = normalize(prev);
        if (!p.running) return prev;
        const timer = p.timer - 1;
        return { ...p, timer, running: timer > 0 };
      });
    }, 1000);
    return () => clearInterval(id);
  }, [state.running]);

  const pressKey = (key: string) =>
    setState((prev: unknown) => {
      const p = normalize(prev);
      if (p.running) return prev;
      let timer: number;
      if (key === "Clear") timer = 0;
      else if (key === "Backspace") timer = Math.floor(p.timer / 10);
      else timer = Math.min(MAX_TIMER, p.timer * 10 + Number(key));
      return { ...p, timer };
    });

  const start = () => {
    if (state.doorOpen || state.timer <= 0) return;
    update({ running: true });
    sendMessage(
      `Microwave started: ${state.mode}, ${state.powerLevel} power, ${formatTime(state.timer)}.`,
    );
  };

  const stop = () => {
    update({ running: false });
    sendMessage(`Microwave stopped with ${formatTime(state.timer)} left.`);
  };

  const locked = state.running;
  const status = state.doorOpen ? "Door open" : state.running ? "Running" : state.timer === 0 ? "Done" : "Ready";

  return (
    <div className="max-w-md p-5 rounded-lg border border-gray-200 bg-gray-50 text-gray-900 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100">
      <h2 className="mb-4 text-center text-xl font-bold">Microwave Oven Control Panel</h2>

      <div className="mb-4 rounded bg-gray-900 px-4 py-3 text-center dark:bg-black">
        <div className="text-4xl font-semibold tabular-nums text-green-400">{formatTime(state.timer)}</div>
        <div className="text-xs uppercase tracking-wide text-green-300">{status}</div>
      </div>

      <div className="space-y-4">
        <div className="flex flex-col">
          <label htmlFor="powerLevel" className={labelClass}>Power Level</label>
          <select
            id="powerLevel"
            value={state.powerLevel}
            className={selectClass}
            onChange={(e) => update({ powerLevel: e.target.value as MicrowaveState["powerLevel"] })}
          >
            {POWER_LEVELS.map((o) => <option key={o} value={o}>{o}</option>)}
          </select>
        </div>

        <div className="flex flex-col">
          <label htmlFor="mode" className={labelClass}>Mode</label>
          <select
            id="mode"
            value={state.mode}
            className={selectClass}
            onChange={(e) => update({ mode: e.target.value as MicrowaveState["mode"] })}
          >
            {MODES.map((o) => <option key={o} value={o}>{o}</option>)}
          </select>
        </div>

        <div className="flex flex-col">
          <label htmlFor="timer" className={labelClass}>Timer (seconds):</label>
          <div className="flex items-center gap-3">
            <input
              type="range"
              id="timer"
              min={0}
              max={MAX_TIMER}
              value={state.timer}
              disabled={locked}
              className="grow disabled:opacity-50"
              onChange={(e) => update({ timer: Number(e.target.value) })}
            />
            <input
              type="number"
              min={0}
              max={MAX_TIMER}
              value={state.timer}
              disabled={locked}
              aria-label="Timer in seconds"
              className={`w-16 tabular-nums ${selectClass} p-1`}
              onChange={(e) => update({ timer: clamp(e.target.value, 0, MAX_TIMER, 0) })}
            />
          </div>
        </div>

        <div className="flex flex-col">
          <span className={labelClass}>Keypad Entry:</span>
          <div className="grid grid-cols-3 gap-2">
            {KEYS.map((key) => (
              <button
                type="button"
                key={key}
                disabled={locked}
                onClick={() => pressKey(key)}
                className="p-3 rounded border border-gray-300 bg-white text-center hover:bg-gray-100 disabled:opacity-50 dark:border-gray-600 dark:bg-gray-800 dark:hover:bg-gray-700"
              >
                {key}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-col">
          <label htmlFor="temperature" className={labelClass}>Temperature (°F)</label>
          <div className="flex items-center gap-3">
            <input
              type="range"
              id="temperature"
              min={100}
              max={500}
              value={state.temperature}
              className="grow"
              onChange={(e) => update({ temperature: Number(e.target.value) })}
            />
            <span className="w-16 text-right tabular-nums">{state.temperature} °F</span>
          </div>
        </div>

        <div className="flex gap-2 pt-1">
          <button
            type="button"
            onClick={() => update({ doorOpen: !state.doorOpen, running: false })}
            className="flex flex-1 items-center justify-center gap-1 px-3 py-2.5 rounded border border-gray-300 hover:bg-gray-100 dark:border-gray-600 dark:hover:bg-gray-800"
          >
            {state.doorOpen ? <DoorClosed size={16} /> : <DoorOpen size={16} />}
            {state.doorOpen ? "Close door" : "Open door"}
          </button>
          {state.running ? (
            <button
              type="button"
              onClick={stop}
              className="flex flex-1 items-center justify-center gap-1 px-3 py-2.5 rounded bg-red-600 text-white hover:bg-red-700 dark:bg-red-500 dark:hover:bg-red-600"
            >
              <Square size={16} /> Stop
            </button>
          ) : (
            <button
              type="button"
              onClick={start}
              disabled={state.doorOpen || state.timer <= 0}
              className="flex flex-1 items-center justify-center gap-1 px-3 py-2.5 rounded bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50 dark:bg-blue-500 dark:hover:bg-blue-600"
            >
              <Play size={16} /> Start
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
