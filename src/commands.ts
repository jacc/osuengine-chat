/**
 * The commands, answered as one line each: `!r [list] [mods] [filters]` (a map to play), `/np` (a map against the
 * sender), `!with <mods>` (the last map on other mods), `!like [map]` (the closest map to one, the next closest each
 * time) and `!help`. What each sender last saw is kept in memory only.
 */
import { type Asker, type Backend, ChatError, type ListName, type MapReport, type Pick } from "./backend.ts";
import { type Filters, readFilters } from "./filters.ts";
import { beatmapIdFrom, type Message } from "./parse.ts";
import { helpLine, mapLine, pickLine } from "./replies.ts";

/** The list words `!r` takes (`!r farm hd`), as players say them. */
const LIST_WORDS: Record<string, ListName> = {
  best: "best", farm: "farm", comfort: "farm", push: "push", quick: "quick", short: "quick", new: "new", fresh: "new", proven: "proven",
};

interface MapOnMods {
  beatmapId: number;
  /** Null: the player's usual. */
  mods: string | null;
}

interface Last extends MapOnMods {
  /** The map was a `!like` answer: the next `!like` goes on from the map it was like. */
  likeOf?: MapOnMods;
}

/** Players, and `!like` rounds, remembered at once; the oldest go first. */
const KEEP = 5_000;

function remember<V>(m: Map<string, V>, key: string, value: V) {
  m.delete(key);
  m.set(key, value);
  while (m.size > KEEP) m.delete(m.keys().next().value!);
}

export class Commands {
  readonly #backend: Backend;
  readonly #pageOf: (username: string) => string | null;
  readonly #last = new Map<string, Last>();
  /** `!like` answers already shown, per player, map and mods. */
  readonly #shown = new Map<string, number[]>();

  constructor(backend: Backend, pageOf: (username: string) => string | null = () => null) {
    this.#backend = backend;
    this.#pageOf = pageOf;
  }

  /** The reply to a message. Throws ChatError for what the player should read; anything else is our trouble. */
  async answer(who: Asker, message: Message): Promise<string> {
    const player = who.nick.toLowerCase();
    switch (message.kind) {
      // The word isn't repeated: the account shouldn't say what a stranger typed.
      case "unknown":
        return "That's not a command I know. !help lists them.";
      case "help":
        return helpLine(this.#pageOf(who.nick.replace(/_/g, " ")));
      case "np": {
        const { np } = message;
        if (!np) throw new ChatError("osu! didn't say which difficulty. Send a link to it: !like <map>, or /np while you play it.");
        if (np.otherRuleset) return "Only osu!standard maps for now.";
        return this.#map(who, np.beatmapId, this.#backend.mods(np.mods.join("")));
      }
      case "with": {
        const last = this.#last.get(player);
        if (!last) throw new ChatError("Send /np or get a map with !r first, then !with HDDT.");
        const mods = this.#backend.mods(message.args);
        if (!mods) throw new ChatError("Name the mods, like !with HDDT");
        return this.#map(who, last.beatmapId, mods);
      }
      case "r": {
        const pick = await this.#backend.recommend(who, { ...recommendArgs(message.args), previous: this.#last.get(player)?.beatmapId ?? null });
        return this.#pick(player, pick);
      }
      case "like":
        return this.#like(who, message.args);
    }
  }

  #pick(player: string, pick: Pick, likeOf?: MapOnMods): string {
    remember(this.#last, player, { beatmapId: pick.map.id, mods: pick.map.mods, likeOf });
    return pickLine(pick);
  }

  async #map(who: Asker, beatmapId: number, mods: string | null): Promise<string> {
    const report: MapReport = await this.#backend.map(who, { beatmapId, mods });
    remember(this.#last, who.nick.toLowerCase(), { beatmapId, mods: report.map.mods });
    return mapLine(report);
  }

  async #like(who: Asker, args: string): Promise<string> {
    const player = who.nick.toLowerCase();
    const typed = args ? beatmapIdFrom(args) : null;
    if (args && !typed) throw new ChatError("Give a map link or id, like !like https://osu.ppy.sh/b/129891");
    const last = this.#last.get(player);
    const seed: MapOnMods | undefined = typed ? { beatmapId: typed, mods: null } : (last?.likeOf ?? last);
    if (!seed) throw new ChatError("Send /np or a map link first: !like <map>");
    const similar = await this.#backend.similar(who, { beatmapId: seed.beatmapId, mods: seed.mods });
    if (!similar.maps.length) throw new ChatError("Nothing at your level plays like it.");
    const round = `${player}:${seed.beatmapId}:${similar.mods}`;
    let shown = this.#shown.get(round) ?? [];
    let next = similar.maps.findIndex((id) => !shown.includes(id));
    // All shown: from the top again.
    if (next < 0) {
      shown = [];
      next = 0;
    }
    const pick = await similar.pick(next);
    remember(this.#shown, round, [...shown, similar.maps[next]]);
    return this.#pick(player, pick, { beatmapId: seed.beatmapId, mods: similar.mods });
  }
}

/** `farm hd bpm>200` → the list, the filters, and the rest as mods. */
export function recommendArgs(args: string): { list: ListName; mods: string; filters: Filters } {
  let list: ListName = "best";
  const mods: string[] = [];
  const { filters, rest } = readFilters(args);
  for (const word of rest) {
    const w = word.toLowerCase();
    if (Object.hasOwn(LIST_WORDS, w)) list = LIST_WORDS[w];
    else mods.push(word);
  }
  return { list, mods: mods.join(" "), filters };
}
