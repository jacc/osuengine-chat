/**
 * What arrives over Bancho's IRC (irc.ppy.sh), read without side effects: protocol lines, a private message's words as
 * a command, and the `/np` action osu! sends ("is listening to [https://osu.ppy.sh/b/123 Artist - Title [Diff]]").
 */
export interface IrcLine {
  /** `nick!user@host` or a server name; null when the line has none. */
  prefix: string | null;
  command: string;
  params: string[];
}

/** One protocol line (no CR LF): `[:prefix] COMMAND param… [:trailing]`. */
export function parseLine(line: string): IrcLine | null {
  let rest = line;
  let prefix: string | null = null;
  if (rest.startsWith(":")) {
    const sp = rest.indexOf(" ");
    if (sp < 0) return null;
    prefix = rest.slice(1, sp);
    rest = rest.slice(sp + 1);
  }
  const params: string[] = [];
  while (rest.length) {
    if (rest.startsWith(":")) {
      params.push(rest.slice(1));
      break;
    }
    const sp = rest.indexOf(" ");
    if (sp < 0) {
      params.push(rest);
      break;
    }
    if (sp > 0) params.push(rest.slice(0, sp));
    rest = rest.slice(sp + 1);
  }
  const command = params.shift();
  return command ? { prefix, command: command.toUpperCase(), params } : null;
}

/** The nick in a `nick!user@host` prefix. */
export const nickOf = (prefix: string | null): string => (prefix ?? "").split("!")[0];

/** An osu! username as Bancho's IRC writes it: spaces as underscores. */
export const ircNick = (username: string): string => username.trim().replace(/ /g, "_");

/** The text of a CTCP ACTION (`/me`, which `/np` sends), else null. */
export function actionText(text: string): string | null {
  const m = text.match(/^\x01ACTION (.*?)\x01?$/s);
  return m ? m[1] : null;
}

/** osu!'s mod names as `/np` writes them (stable: +Hidden, -Easy, ~Relax~; lazer: +HD), by acronym. */
const MOD_NAMES: Record<string, string> = {
  easy: "EZ", nofail: "NF", halftime: "HT", daycore: "HT", hardrock: "HR", suddendeath: "SD", perfect: "PF",
  doubletime: "DT", nightcore: "NC", hidden: "HD", flashlight: "FL", relax: "RX", autopilot: "AP", spunout: "SO",
  touchdevice: "TD", scorev2: "V2",
};
const ACRONYMS = new Set(Object.values(MOD_NAMES));

export interface NowPlaying {
  beatmapId: number;
  /** Acronyms, as osu! named them (NF and the like included). */
  mods: string[];
  /** Another ruleset's map (`<Taiko>`, `<osu!mania>`…): only osu!standard is supported. */
  otherRuleset: boolean;
}

/** A `/np` action: the map's link and any mods after it, else null. */
export function parseNp(action: string): NowPlaying | null {
  if (!/^is (listening to|playing|watching|editing)\b/.test(action)) return null;
  const link = action.match(/\[(https?:\/\/osu\.ppy\.sh\/\S+)/);
  // A difficulty's link in any of its forms (stable writes /beatmapsets/1#/2, older clients /b/2); a set's alone is no map.
  const id = link?.[1].match(/(?:\/b\/|\/beatmaps\/|#\w*\/)(\d+)/);
  if (!link || !id) return null;
  const after = action.slice(action.lastIndexOf("]") + 1);
  const mods: string[] = [];
  for (const [, word] of after.matchAll(/[+\-~](\w+)/g)) {
    const acronym = MOD_NAMES[word.toLowerCase()] ?? (ACRONYMS.has(word.toUpperCase()) ? word.toUpperCase() : null);
    if (acronym && !mods.includes(acronym)) mods.push(acronym);
  }
  const otherRuleset = /#(taiko|fruits|mania)\//.test(link[1]) || /<[^>]*(taiko|catch|fruits|mania)[^>]*>/i.test(action);
  return { beatmapId: Number(id[1]), mods, otherRuleset };
}

/** The beatmap id in what someone pasted: a difficulty's link in any of osu!'s forms, or the bare id. */
export function beatmapIdFrom(text: string): number | null {
  const t = text.trim();
  if (/^\d+$/.test(t)) return Number(t);
  const m = t.match(/#(?:osu|taiko|fruits|mania)\/(\d+)/) ?? t.match(/\/(?:b|beatmaps)\/(\d+)/);
  return m ? Number(m[1]) : null;
}

export type CommandName = "r" | "with" | "like" | "help";

/** The command words people type. */
const NAMES: Record<string, CommandName> = {
  r: "r", rec: "r", recommend: "r",
  with: "with", w: "with",
  like: "like", l: "like",
  help: "help", h: "help", commands: "help",
};

/** A private message, read. `np` null: osu! linked a mapset, not one of its difficulties. */
export type Message = { kind: "np"; np: NowPlaying | null } | { kind: CommandName; args: string } | { kind: "unknown" };

/** A `/np` with a link to a mapset alone. */
const SET_NP = /^is (listening to|playing|watching|editing) \[https?:\/\/osu\.ppy\.sh\/(beatmapsets|s)\//;

/** What a private message asks of the bot. Null when it's plain chat (or another `/me`), which is left alone. */
export function readMessage(text: string): Message | null {
  const action = actionText(text);
  if (action != null) {
    const np = parseNp(action);
    return np || SET_NP.test(action) ? { kind: "np", np } : null;
  }
  const m = text.trim().match(/^!([a-z]\S*)\s*(.*)$/is);
  if (!m) return null;
  const word = m[1].toLowerCase();
  return Object.hasOwn(NAMES, word) ? { kind: NAMES[word], args: m[2].trim() } : { kind: "unknown" };
}
