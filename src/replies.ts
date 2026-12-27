/** What the player gets back: one line per answer, in osu!'s link syntax (`[url text]`). */
import type { Gain, MapInfo, MapReport, Pick } from "./backend.ts";

const SEP = " | ";
const NAME_MAX = 90;

const INT = new Intl.NumberFormat("en-US");
const int = (n: number) => INT.format(Math.round(n));
const pp = (n: number) => `${int(n)}pp`;
const percent = (p: number) => `${Math.round(p * 100)}%`;
const time = (s: number) => `${Math.floor(Math.round(s) / 60)}:${String(Math.round(s) % 60).padStart(2, "0")}`;
/** "+1.2", "−1.2", or "±0.0" once rounding leaves nothing. */
const signed = (n: number) => {
  const r = Number(n.toFixed(1));
  return `${r > 0 ? "+" : r < 0 ? "−" : "±"}${Math.abs(r).toFixed(1)}`;
};

/** A link in osu!'s chat. The text may hold brackets (a difficulty's name); osu! reads the link up to the last one. */
export const chatLink = (url: string, text: string) => `[${url} ${text}]`;

/** `Artist - Title [Version]` as a link to the map, cut to fit a line. */
export function mapLink(m: Omit<MapInfo, "mods" | "stars">): string {
  let name = `${m.artist} - ${m.title} [${m.version}]`;
  if (name.length > NAME_MAX) name = `${m.title} [${m.version}]`.slice(0, NAME_MAX);
  return chatLink(`https://osu.ppy.sh/beatmaps/${m.id}`, name);
}

export const modsText = (mods: string) => (mods === "NM" || !mods ? "Nomod" : mods);

/** The map with its facts on the mods: `[… xi - FREEDOM DiVE [FOUR DIMENSIONS]] HDDT 9.10★ 4:23 222 BPM`. */
function mapText(m: MapInfo): string {
  const parts = [mapLink(m), modsText(m.mods), `${m.stars.toFixed(2)}★`];
  if (m.length) parts.push(time(m.length));
  if (m.bpm) parts.push(`${Math.round(m.bpm)} BPM`);
  return parts.join(" ");
}

const gainText = (g: Gain) => `${signed(g.total)}pp to #${int(g.rank)}`;
const oddsText = (g: Gain) => `FC ${percent(g.fcChance)}, pass ${percent(g.passChance)}`;

/** A map to play (`!r`, `!like`): its facts, what it's worth to the player, the odds, why, and a download. */
export function pickLine({ map, gain, reason }: Pick): string {
  return [
    mapText(map),
    `FC at ${gain.accuracy.toFixed(1)}% ${pp(gain.pp)}, ${gainText(gain)}`,
    oddsText(gain),
    ...(reason ? [reason] : []),
    chatLink(`https://osu.direct/api/d/${map.setId}`, "Download"),
  ].join(SEP);
}

/** One map against the player (`/np`, `!with`): pp at each accuracy (theirs marked), what an FC does and the odds. */
export function mapLine({ map, gain, accuracies }: MapReport): string {
  if (!gain) return [mapText(map), "An FC here wouldn't add pp for you"].join(SEP);
  const table = accuracies
    .map((r) => `${Number.isInteger(r.accuracy) ? r.accuracy : r.accuracy.toFixed(1)}%: ${pp(r.pp)}${r.yours ? " (yours)" : ""}`)
    .join(", ");
  return [mapText(map), table, `${gainText(gain)} on an FC`, oddsText(gain)].join(SEP);
}

/** `!help`. `page` is a link to the player's own page, if there is one. */
export const helpLine = (page: string | null) =>
  [
    "!r [mods] [filters] for a map to play, like !r hd bpm>200 stars<6.5",
    "/np for your pp and odds on a map, then !with HDDT for other mods",
    "!like [map] for one that plays like it",
    ...(page ? [chatLink(page, "All your picks")] : []),
  ].join(SEP);
