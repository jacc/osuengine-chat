/**
 * What the bot needs from whatever knows about players and maps. The bot reads messages, keeps the conversation and
 * writes the replies; a backend decides what to recommend and works out the figures. osu!engine's is its recommendation
 * engine; examples/backend.ts is one with a few made-up maps.
 */
import type { Filters } from "./filters.ts";

/** The lists `!r` draws from. */
export type ListName = "best" | "farm" | "push" | "quick" | "new" | "proven";

/** Who's asking, for every call. */
export interface Asker {
  /** The sender's IRC nick: their osu! username with spaces as underscores (a name's own underscores look the same). */
  nick: string;
  /** Free for the backend to note things on (the player's osu! id, say). `onAnswer` gets it back. */
  notes: Record<string, unknown>;
}

export interface MapInfo {
  id: number;
  setId: number;
  artist: string;
  title: string;
  version: string;
  /** The mods the figures are for, as acronyms: `HDDT`, or `NM` for none. */
  mods: string;
  stars: number;
  /** Seconds, with the mods. */
  length?: number;
  /** With the mods. */
  bpm?: number;
}

/** What a full combo on the map would do for the player. */
export interface Gain {
  /** The accuracy they'd likely get, in percent. */
  accuracy: number;
  pp: number;
  /** How much their total would go up. */
  total: number;
  rank: number;
  /** The chance of a full combo and of a pass, 0 to 1. */
  fcChance: number;
  passChance: number;
}

/** A map to play. */
export interface Pick {
  map: MapInfo;
  gain: Gain;
  /** Why this one, in a few words. */
  reason: string | null;
}

/** One map against the player. */
export interface MapReport {
  map: MapInfo;
  /** Null when a full combo wouldn't add anything. */
  gain: Gain | null;
  /** pp at a few accuracies; `yours` marks the one the player would likely get. */
  accuracies: { accuracy: number; pp: number; yours: boolean }[];
}

/** Maps that play like another one. */
export interface Similar {
  /** The mods they were compared on. */
  mods: string;
  /** Beatmap ids, the closest first. */
  maps: number[];
  /** The pick at an index of `maps`. */
  pick(index: number): Pick | Promise<Pick>;
}

/** Any method may throw a ChatError with words for the player; anything else thrown gets a general apology. */
export interface Backend {
  /** Mods as typed (`hddt`, `+HD`), as the backend writes them. Null when they name none that matter. */
  mods(text: string): string | null;
  /**
   * One map to play, in the filters (fits() says whether a map is). `mods` is as typed, empty for the player's usual;
   * `previous` is the last map they saw.
   */
  recommend(who: Asker, ask: { list: ListName; mods: string; filters: Filters; previous: number | null }): Promise<Pick>;
  /** The player's figures on a map. `mods` null is what they play most. */
  map(who: Asker, ask: { beatmapId: number; mods: string | null }): Promise<MapReport>;
  similar(who: Asker, ask: { beatmapId: number; mods: string | null }): Promise<Similar>;
}

/** An error whose message is written for the player: the bot sends it as is. */
export class ChatError extends Error {
  override name = "ChatError";
}
