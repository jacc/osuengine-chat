/**
 * What `!r` can be narrowed to: `bpm>200`, `stars<=6.5`, `length<2:00`, `ar=9-9.5`, or short, `6-7*` and `180bpm`.
 * Read into ranges here; the backend looks for maps in them, with fits().
 */
import { ChatError } from "./backend.ts";

const FACTS = ["stars", "bpm", "length", "ar", "od", "cs"] as const;
/** A map's facts, all with the mods. Length is in seconds. */
export type Fact = (typeof FACTS)[number];

/** Both ends are included; a missing one is open. */
export interface Range {
  min?: number;
  max?: number;
}
/** At least one end each. A map fits when it's in every range. */
export type Filters = Partial<Record<Fact, Range>>;

/** The fact words people type. */
const NAMES: Record<string, Fact> = {
  stars: "stars", star: "stars", sr: "stars", bpm: "bpm", length: "length", len: "length", time: "length", drain: "length",
  ar: "ar", od: "od", cs: "cs",
};

/** Steps in 1: facts are compared as players see them, BPM and seconds whole and the rest to 0.01. */
const steps = (fact: Fact) => (fact === "bpm" || fact === "length" ? 1 : 100);

/** `length=2:00` takes this many seconds either way: nobody means the exact second. */
const LENGTH_ABOUT = 10;
/** A length without a unit is in minutes under this, and in seconds from it on. */
const MINUTES_UNDER = 10;

const HOW = "Filters go like bpm>200, stars<6.5, length<2:00 or ar=9-9.5. od and cs work too.";

/** A number as typed (`6.5`, `6,5`), with how many decimals it has; null when it isn't one. */
function number(text: string): { value: number; decimals: number } | null {
  const m = text.match(/^(\d{1,4})(?:[.,](\d{1,3}))?$/);
  return m && { value: Number(`${m[1]}.${m[2] ?? 0}`), decimals: m[2]?.length ?? 0 };
}

/** Seconds in `2:30`, `2m30s`, `2m`, `150s`, `150` or `2.5`. */
function seconds(text: string): number | null {
  const m = text.match(/^(\d{1,3}):([0-5]\d)$/) ?? text.match(/^(\d{1,3})m(?:in)?(?:(\d{1,2})s?)?$/i);
  if (m) return Number(m[1]) * 60 + Number(m[2] ?? 0);
  const n = number(text.replace(/s(ec)?$/i, ""));
  if (!n) return null;
  return n.value < MINUTES_UNDER && !/s/i.test(text) ? n.value * 60 : n.value;
}

/** A value of a fact, its unit allowed after it. */
function valueOf(fact: Fact, text: string): { value: number; decimals: number } | null {
  if (fact === "length") {
    const value = seconds(text);
    return value == null ? null : { value, decimals: 0 };
  }
  return number(fact === "stars" ? text.replace(/(\*|★|stars?)$/i, "") : fact === "bpm" ? text.replace(/bpm$/i, "") : text);
}

/** The range `<fact><op><value>` asks for, in steps; null when the value can't be read. */
function rangeOf(fact: Fact, op: string, text: string): Range | null {
  const per = steps(fact);
  // The nudge keeps 5.1 × 100 = 509.99… at 510.
  const up = (v: number) => Math.ceil(v * per - 1e-6);
  const down = (v: number) => Math.floor(v * per + 1e-6);
  const v = valueOf(fact, text);
  switch (op) {
    case "<": return v && { max: up(v.value) - 1 };
    case ">": return v && { min: down(v.value) + 1 };
    case "<=": return v && { max: down(v.value) };
    case ">=": return v && { min: up(v.value) };
  }
  if (!v) {
    const [from, to, more] = text.split("-").map((t) => valueOf(fact, t));
    return from && to && more === undefined ? { min: up(from.value), max: down(to.value) } : null;
  }
  if (fact === "length") return { min: up(v.value - LENGTH_ABOUT), max: down(v.value + LENGTH_ABOUT) };
  if (fact === "bpm") return { min: up(v.value), max: down(v.value) };
  // What starts with the digits typed: 6* is 6.00 to 6.99, 6.5* is 6.50 to 6.59, AR 9 is 9.00 to 9.09.
  const decimals = Math.min(2, fact === "stars" ? v.decimals : Math.max(1, v.decimals));
  return { min: up(v.value), max: up(v.value) + 10 ** (2 - decimals) - 1 };
}

const OPS: Record<string, string> = { "=<": "<=", "=>": ">=", "≤": "<=", "≥": ">=", "==": "=", ":": "=" };

/** The filters in a command's words, and the words that aren't any. Throws a ChatError for one that can't be read. */
export function readFilters(text: string): { filters: Filters; rest: string[] } {
  const found = new Map<Fact, Range>();
  const rest: string[] = [];
  for (const word of text.replace(/\s*(<=|>=|=<|=>|==|[<>=:≤≥])\s*/g, "$1").split(/\s+/).filter(Boolean)) {
    const long = word.match(/^(.*?)(<=|>=|=<|=>|==|[<>=:≤≥])(.*)$/);
    const short = word.match(/^\d.*?(\*|★|stars?|bpm)$/i);
    if (!long && !short) {
      rest.push(word);
      continue;
    }
    const name = long ? long[1].toLowerCase() : /bpm$/i.test(word) ? "bpm" : "stars";
    const fact = Object.hasOwn(NAMES, name) ? NAMES[name] : null;
    const range = fact && rangeOf(fact, long ? (OPS[long[2]] ?? long[2]) : "=", long ? long[3] : word);
    if (!range) throw new ChatError(HOW);
    // The same fact twice (`bpm>180 bpm<220`): both hold.
    const was = found.get(fact);
    const min = Math.max(was?.min ?? -Infinity, range.min ?? -Infinity);
    const max = Math.min(was?.max ?? Infinity, range.max ?? Infinity);
    if (min > max) throw new ChatError("No map can fit those filters together.");
    found.set(fact, { ...(min > -Infinity && { min }), ...(max < Infinity && { max }) });
  }
  // In one order, however they were typed, so the same filters always look the same.
  const filters: Filters = {};
  for (const fact of FACTS) {
    const r = found.get(fact);
    if (r) filters[fact] = { ...(r.min != null && { min: r.min / steps(fact) }), ...(r.max != null && { max: r.max / steps(fact) }) };
  }
  return { filters, rest };
}

/** Whether a map with these facts passes the filters. One whose filtered fact isn't known doesn't. */
export function fits(filters: Filters, facts: Partial<Record<Fact, number>>): boolean {
  return FACTS.every((fact) => {
    const range = filters[fact];
    if (!range) return true;
    const value = facts[fact];
    if (value == null) return false;
    const shown = Math.round(value * steps(fact)) / steps(fact);
    return shown >= (range.min ?? -Infinity) && shown <= (range.max ?? Infinity);
  });
}
