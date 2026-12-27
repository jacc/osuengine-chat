import assert from "node:assert/strict";
import { test } from "node:test";
import { actionText, beatmapIdFrom, ircNick, nickOf, parseLine, parseNp, readMessage } from "../src/index.ts";

test("IRC lines: prefix, command, params and the trailing one", () => {
  assert.deepEqual(parseLine(":some_player!cho@ppy.sh PRIVMSG the_bot :!r hddt"), {
    prefix: "some_player!cho@ppy.sh", command: "PRIVMSG", params: ["the_bot", "!r hddt"],
  });
  assert.deepEqual(parseLine("PING :cho.ppy.sh"), { prefix: null, command: "PING", params: ["cho.ppy.sh"] });
  assert.equal(parseLine(":cho.ppy.sh 464 the_bot :Bad authentication token.")?.command, "464");
  assert.equal(nickOf("some_player!cho@ppy.sh"), "some_player");
  assert.equal(ircNick("some player"), "some_player");
});

const MAP = "[https://osu.ppy.sh/beatmapsets/39804#/129891 xi - FREEDOM DiVE [FOUR DIMENSIONS]]";
const mods = (after: string) => parseNp(`is playing ${MAP} ${after}`)?.mods;

test("/np: the map in stable's, lazer's and older links", () => {
  const np = { beatmapId: 129891, mods: [], otherRuleset: false };
  assert.deepEqual(parseNp(actionText(`\x01ACTION is listening to ${MAP}\x01`)!), np);
  assert.deepEqual(parseNp("is listening to [https://osu.ppy.sh/b/129891 xi - FREEDOM DiVE [FOUR DIMENSIONS]]"), np);
  assert.deepEqual(parseNp("is editing [https://osu.ppy.sh/beatmaps/129891 xi - FREEDOM DiVE [-Easy +Hidden]]"), np);
  assert.equal(parseNp("is playing [https://osu.ppy.sh/beatmapsets/39804#taiko/129891 xi - x [y]] <Taiko>")?.otherRuleset, true);
  assert.equal(parseNp("waves"), null);
});

test("/np: mods, with the minus osu! puts before the ones that make a map easier", () => {
  assert.deepEqual(mods("+Hidden +DoubleTime"), ["HD", "DT"]);
  assert.deepEqual(mods("-Easy +Hidden"), ["EZ", "HD"]);
  assert.deepEqual(mods("-NoFail -HalfTime"), ["NF", "HT"]);
  assert.deepEqual(mods("~Relax~"), ["RX"]);
  assert.deepEqual(mods("<osu!> +HD +HR"), ["HD", "HR"]);
});

test("messages: commands and /np are read, chat is left alone", () => {
  assert.deepEqual(readMessage("!r hddt"), { kind: "r", args: "hddt" });
  assert.deepEqual(readMessage(" !WITH HR "), { kind: "with", args: "HR" });
  assert.deepEqual(readMessage("!foo bar"), { kind: "unknown" });
  assert.deepEqual(readMessage("!constructor"), { kind: "unknown" });
  assert.equal(readMessage(`\x01ACTION is playing ${MAP}\x01`)?.kind, "np");
  assert.deepEqual(readMessage("\x01ACTION is listening to [https://osu.ppy.sh/beatmapsets/39804 xi - x]\x01"), { kind: "np", np: null });
  for (const chat of ["hey what's up", "!", "!!!", "! wow", "\x01ACTION is playing football\x01", "help"]) assert.equal(readMessage(chat), null, chat);
});

test("a map from what someone pasted", () => {
  for (const t of ["129891", "https://osu.ppy.sh/b/129891", "https://osu.ppy.sh/beatmapsets/39804#osu/129891", "osu.ppy.sh/beatmaps/129891"])
    assert.equal(beatmapIdFrom(t), 129891, t);
  assert.equal(beatmapIdFrom("https://osu.ppy.sh/beatmapsets/39804"), null);
});
