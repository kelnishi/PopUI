import { useSharedState, sendMessage } from "popui";
import { Check } from "lucide-react";

interface Abilities {
  strength: number;
  dexterity: number;
  constitution: number;
  intelligence: number;
  wisdom: number;
  charisma: number;
}

interface CharacterState {
  name: string;
  race: string;
  class: string;
  alignment: string;
  level: number;
  abilities: Abilities;
  hairColor: string;
}

const RACES = ["Human", "Elf", "Dwarf", "Halfling", "Orc"];
const CLASSES = ["Fighter", "Wizard", "Rogue", "Cleric", "Ranger", "Paladin"];
const ALIGNMENTS = [
  "Lawful Good", "Neutral Good", "Chaotic Good",
  "Lawful Neutral", "True Neutral", "Chaotic Neutral",
  "Lawful Evil", "Neutral Evil", "Chaotic Evil",
];
const ABILITY_KEYS: (keyof Abilities)[] = [
  "strength", "dexterity", "constitution", "intelligence", "wisdom", "charisma",
];

const INITIAL: CharacterState = {
  name: "",
  race: "Human",
  class: "Fighter",
  alignment: "True Neutral",
  level: 1,
  abilities: {
    strength: 10, dexterity: 10, constitution: 10,
    intelligence: 10, wisdom: 10, charisma: 10,
  },
  hairColor: "#000000",
};

function score(value: unknown, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) ? Math.max(1, Math.min(20, Math.round(n))) : fallback;
}

function text(value: unknown, fallback: string): string {
  return typeof value === "string" ? value : fallback;
}

// The state can be replaced from outside with any JSON, so every render reads it through this.
function normalize(raw: unknown): CharacterState {
  const s = (raw && typeof raw === "object" ? raw : {}) as Partial<CharacterState>;
  const a = (s.abilities && typeof s.abilities === "object" ? s.abilities : {}) as Partial<Abilities>;
  const abilities = {} as Abilities;
  for (const key of ABILITY_KEYS) abilities[key] = score(a[key], INITIAL.abilities[key]);
  const hair = text(s.hairColor, INITIAL.hairColor);
  return {
    name: text(s.name, INITIAL.name),
    race: text(s.race, INITIAL.race),
    class: text(s.class, INITIAL.class),
    alignment: text(s.alignment, INITIAL.alignment),
    level: score(s.level, INITIAL.level),
    abilities,
    hairColor: /^#[0-9a-fA-F]{6}$/.test(hair) ? hair : INITIAL.hairColor,
  };
}

// A value set from outside may not be one of the listed options; show it rather than drop it.
function withCurrent(options: string[], current: string): string[] {
  return options.includes(current) ? options : [current, ...options];
}

const labelClass = "block mb-1 text-sm font-semibold text-gray-800 dark:text-gray-200";
const fieldClass =
  "w-full px-2 py-2 rounded border border-gray-300 bg-white text-gray-900 " +
  "dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100";

export default function CharacterSheet() {
  const [raw, setState] = useSharedState(INITIAL);
  const state = normalize(raw);

  const update = (patch: Partial<CharacterState>) =>
    setState((prev: unknown) => ({ ...normalize(prev), ...patch }));

  const updateAbility = (key: keyof Abilities, value: number) =>
    setState((prev: unknown) => {
      const p = normalize(prev);
      return { ...p, abilities: { ...p.abilities, [key]: value } };
    });

  const submit = (e: { preventDefault(): void }) => {
    e.preventDefault();
    sendMessage(`Character sheet submitted${state.name ? ` for ${state.name}` : ""}.`);
  };

  return (
    <div className="max-w-xl p-4 text-gray-900 dark:text-gray-100">
      <h2 className="mb-4 text-xl font-bold">Edit RPG Character Sheet</h2>
      <form onSubmit={submit} className="space-y-4">
        <div>
          <label className={labelClass} htmlFor="name">Character Name</label>
          <input
            type="text"
            id="name"
            value={state.name}
            className={fieldClass}
            placeholder="Enter character name"
            onChange={(e) => update({ name: e.target.value })}
          />
        </div>

        <div>
          <label className={labelClass} htmlFor="race">Race</label>
          <select
            id="race"
            value={state.race}
            className={fieldClass}
            onChange={(e) => update({ race: e.target.value })}
          >
            {withCurrent(RACES, state.race).map((o) => <option key={o} value={o}>{o}</option>)}
          </select>
        </div>

        <div>
          <label className={labelClass} htmlFor="class">Class</label>
          <select
            id="class"
            value={state.class}
            className={fieldClass}
            onChange={(e) => update({ class: e.target.value })}
          >
            {withCurrent(CLASSES, state.class).map((o) => <option key={o} value={o}>{o}</option>)}
          </select>
        </div>

        <div>
          <label className={labelClass} htmlFor="alignment">Alignment</label>
          <select
            id="alignment"
            value={state.alignment}
            className={fieldClass}
            onChange={(e) => update({ alignment: e.target.value })}
          >
            {withCurrent(ALIGNMENTS, state.alignment).map((o) => <option key={o} value={o}>{o}</option>)}
          </select>
        </div>

        <div>
          <label className={labelClass} htmlFor="level">
            Level: <span className="tabular-nums">{state.level}</span>
          </label>
          <input
            type="range"
            id="level"
            min={1}
            max={20}
            value={state.level}
            className="w-full"
            onChange={(e) => update({ level: Number(e.target.value) })}
          />
        </div>

        <div>
          <h3 className="mb-2 text-lg font-semibold">Ability Scores</h3>
          <div className="grid grid-cols-2 gap-x-5 gap-y-3">
            {ABILITY_KEYS.map((key) => (
              <div key={key}>
                <label className={`${labelClass} capitalize`} htmlFor={key}>
                  {key}: <span className="tabular-nums">{state.abilities[key]}</span>
                </label>
                <input
                  type="range"
                  id={key}
                  min={1}
                  max={20}
                  value={state.abilities[key]}
                  className="w-full"
                  onChange={(e) => updateAbility(key, Number(e.target.value))}
                />
              </div>
            ))}
          </div>
        </div>

        <div>
          <label className={labelClass} htmlFor="hairColor">Hair Color</label>
          <input
            type="color"
            id="hairColor"
            value={state.hairColor}
            className="w-full h-10 p-0 rounded border border-gray-300 bg-transparent dark:border-gray-600"
            onChange={(e) => update({ hairColor: e.target.value })}
          />
        </div>

        <button
          type="submit"
          className="flex w-full items-center justify-center gap-1 px-3 py-2.5 rounded bg-green-600 text-white hover:bg-green-700 dark:bg-green-500 dark:hover:bg-green-600"
        >
          <Check size={16} /> Submit
        </button>
      </form>
    </div>
  );
}
