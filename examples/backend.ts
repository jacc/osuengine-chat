/** A backend with three maps and made-up figures, to try the bot with. A real one works them out for each player. */
import { type Backend, ChatError, fits, type Gain, type MapInfo } from "../src/index.ts";

const MAPS: Omit<MapInfo, "mods">[] = [
  { id: 129891, setId: 39804, artist: "xi", title: "FREEDOM DiVE", version: "FOUR DIMENSIONS", stars: 7.07, length: 263, bpm: 222 },
  { id: 75, setId: 1, artist: "Kenji Ninuma", title: "DISCO PRINCE", version: "Normal", stars: 2.55, length: 142, bpm: 120 },
  { id: 53, setId: 3, artist: "Ni-Ni", title: "1,2,3,4, 007 [Wipeout Series]", version: "-Crusin-", stars: 1.45, length: 109, bpm: 172 },
];
const GAIN: Gain = { accuracy: 98.1, pp: 312, total: 14.2, rank: 12_345, fcChance: 0.34, passChance: 0.81 };

const on = (id: number, mods: string | null): MapInfo => {
  const map = MAPS.find((m) => m.id === id);
  if (!map) throw new ChatError(`This demo only knows maps ${MAPS.map((m) => m.id).join(", ")}.`);
  return { ...map, mods: mods ?? "NM" };
};

export const demo: Backend = {
  mods(text) {
    const mods = text.toUpperCase().replace(/[^A-Z]/g, "");
    if (mods && !/^(HD|HR|DT|EZ|NM)+$/.test(mods)) throw new ChatError("The demo knows HD, HR, DT and EZ.");
    return mods || null;
  },
  async recommend(_who, { mods, filters, previous }) {
    const found = MAPS.filter((m) => fits(filters, m));
    if (!found.length) throw new ChatError("None of the demo's three maps fit that.");
    const left = found.length > 1 ? found.filter((m) => m.id !== previous) : found;
    const { id } = left[Math.floor(Math.random() * left.length)];
    return { map: on(id, demo.mods(mods)), gain: GAIN, reason: "Made up for the demo" };
  },
  async map(_who, { beatmapId, mods }) {
    const accuracies = [95, 98, 98.1, 99, 100].map((accuracy) => ({ accuracy, pp: Math.round(312 * 1.08 ** (accuracy - 98.1)), yours: accuracy === 98.1 }));
    return { map: on(beatmapId, mods), gain: GAIN, accuracies };
  },
  async similar(_who, { beatmapId, mods }) {
    const maps = MAPS.filter((m) => m.id !== beatmapId).map((m) => m.id);
    return { mods: mods ?? "NM", maps, pick: (i) => ({ map: on(maps[i], mods), gain: GAIN, reason: null }) };
  },
};
