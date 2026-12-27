import assert from "node:assert/strict";
import { test } from "node:test";
import { type Backend, ChatError, Commands, LINE_MAX, type MapInfo, type Pick, helpLine, mapLine, pickLine, readMessage, recommendArgs } from "../src/index.ts";

const map: MapInfo = { id: 129891, setId: 39804, artist: "xi", title: "FREEDOM DiVE", version: "FOUR DIMENSIONS", mods: "HDDT", stars: 9.1, length: 263, bpm: 222 };
const gain = { accuracy: 98.12, pp: 512.4, total: 14.24, rank: 12345, fcChance: 0.34, passChance: 0.812 };
const pick: Pick = { map, gain, reason: "Your kind of aim" };

test("replies: one line in osu!'s link syntax, under the length limit", () => {
  assert.equal(
    pickLine(pick),
    "[https://osu.ppy.sh/beatmaps/129891 xi - FREEDOM DiVE [FOUR DIMENSIONS]] HDDT 9.10★ 4:23 222 BPM | FC at 98.1% 512pp, +14.2pp to #12,345 | FC 34%, pass 81% | Your kind of aim | [https://osu.direct/api/d/39804 Download]",
  );
  const accuracies = [{ accuracy: 95, pp: 400, yours: false }, { accuracy: 98.12, pp: 512, yours: true }, { accuracy: 100, pp: 600, yours: false }];
  assert.match(mapLine({ map, gain, accuracies }), /95%: 400pp, 98\.1%: 512pp \(yours\), 100%: 600pp \| \+14\.2pp to #12,345 on an FC \| FC 34%, pass 81%$/);
  assert.match(mapLine({ map: { ...map, mods: "NM", stars: 7 }, gain: null, accuracies: [] }), /Nomod 7\.00★ 4:23 222 BPM \| An FC here wouldn't add pp for you$/);
  const long = pickLine({ ...pick, map: { ...map, artist: "a".repeat(200), title: "b".repeat(200) } });
  for (const l of [pickLine(pick), long, helpLine("https://osuengine.com/u/some%20player")]) assert.ok(l.length <= LINE_MAX && !l.includes("\n"));
});

/** Knows every map; `!like` finds 2, 3 and 4. Keeps what it was asked. */
function fake() {
  const asked: unknown[] = [];
  const backend: Backend = {
    mods: (t) => {
      if (t === "XX") throw new ChatError("No such mods.");
      return t.toUpperCase() || null;
    },
    recommend: async (_who, ask) => (asked.push(ask), { ...pick, map: { ...map, id: 1 } }),
    map: async (_who, ask) => (asked.push(ask), { map: { ...map, id: ask.beatmapId, mods: ask.mods ?? "HR" }, gain, accuracies: [] }),
    similar: async (_who, ask) => (asked.push(ask), { mods: ask.mods ?? "HR", maps: [2, 3, 4], pick: (i) => ({ ...pick, map: { ...map, id: [2, 3, 4][i] } }) }),
  };
  const commands = new Commands(backend, (name) => `https://example.com/${encodeURIComponent(name)}`);
  const say = (text: string, nick = "some_player") => commands.answer({ nick, notes: {} }, readMessage(text)!);
  return { asked, say };
}
const idOf = (reply: string) => Number(reply.match(/beatmaps\/(\d+)/)?.[1]);

test("!r: a list word and mods, and the last map goes along", async () => {
  assert.deepEqual(recommendArgs("farm hd"), { list: "farm", mods: "hd", filters: {} });
  assert.deepEqual(recommendArgs("HR fresh"), { list: "new", mods: "HR", filters: {} });
  assert.deepEqual(recommendArgs("push bpm > 200 hd dt"), { list: "push", mods: "hd dt", filters: { bpm: { min: 201 } } });
  const { asked, say } = fake();
  await say("!r");
  await say("!r push hddt");
  await say("!r 6-7*");
  assert.deepEqual(asked, [
    { list: "best", mods: "", filters: {}, previous: null },
    { list: "push", mods: "hddt", filters: {}, previous: 1 },
    { list: "best", mods: "", filters: { stars: { min: 6, max: 7 } }, previous: 1 },
  ]);
  await assert.rejects(say("!r pp>300"), (e) => e instanceof ChatError && !e.message.includes("300"));
});

test("!with: the last map, on the mods named", async () => {
  const { asked, say } = fake();
  await assert.rejects(say("!with HR"), ChatError);
  await say("\x01ACTION is playing [https://osu.ppy.sh/b/75 a - b [c]] -Easy\x01");
  await assert.rejects(say("!with"), /Name the mods/);
  await assert.rejects(say("!with XX"), /No such mods/);
  await say("!with hddt");
  await assert.rejects(say("!with HR", "someone_else"), ChatError);
  assert.deepEqual(asked, [{ beatmapId: 75, mods: "EZ" }, { beatmapId: 75, mods: "HDDT" }]);
});

test("!like: the next closest each time, from the same map, then from the top", async () => {
  const { say } = fake();
  await assert.rejects(say("!like"), /Send \/np/);
  await assert.rejects(say("!like nonsense"), /map link or id/);
  assert.deepEqual([idOf(await say("!like 75")), idOf(await say("!like")), idOf(await say("!l 75")), idOf(await say("!like"))], [2, 3, 4, 2]);
});

test("a stranger's words aren't repeated, and !help links their page", async () => {
  const { say } = fake();
  assert.ok(!(await say("!buy-gold example.com")).includes("gold"));
  assert.match(await say("!help"), /\[https:\/\/example\.com\/some%20player All your picks\]$/);
});
