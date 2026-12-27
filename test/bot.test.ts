/** The client and the bot against a Bancho of our own on localhost. */
import assert from "node:assert/strict";
import net from "node:net";
import { type TestContext, test } from "node:test";
import { type Answered, type Backend, BanchoClient, ChatBot, type Log, LINE_MAX, ircText } from "../src/index.ts";
import { demo } from "../examples/backend.ts";

const quiet: Log = { debug: () => undefined, info: () => undefined, warn: () => undefined, error: () => undefined };
const until = async (ok: () => boolean, ms = 3_000) => {
  for (const end = Date.now() + ms; !ok() && Date.now() < end; ) await new Promise((r) => setTimeout(r, 5));
  assert.ok(ok(), "never happened");
};

/** `greet`: what a login gets back. `got`: every line received. */
async function bancho(t: TestContext, greet = ":cho.ppy.sh 001 some_bot :Welcome\r\n") {
  const got: string[] = [];
  const sockets = new Set<net.Socket>();
  let logins = 0;
  const server = net.createServer((s) => {
    sockets.add(s);
    s.setEncoding("utf8");
    s.on("error", () => undefined);
    s.on("close", () => sockets.delete(s));
    s.on("data", (d: string) => {
      got.push(...d.split("\r\n").filter(Boolean));
      if (d.includes("USER ")) logins++, s.write(greet);
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => {
    for (const s of sockets) s.destroy();
    server.close();
  });
  return {
    got,
    logins: () => logins,
    account: { host: "127.0.0.1", port: (server.address() as net.AddressInfo).port, user: "some bot", password: "pw" },
    send: (line: string) => sockets.forEach((s) => s.write(`${line}\r\n`)),
    drop: () => sockets.forEach((s) => s.destroy()),
    sent: () => got.filter((l) => l.startsWith("PRIVMSG")),
  };
}
const timing = { sendGapMs: 20, retryMinMs: 20, retryAuthMinMs: 40 };

test("logs in, answers PINGs, and hears private messages to itself only", async (t) => {
  const b = await bancho(t);
  const heard: [string, string][] = [];
  const c = new BanchoClient(b.account, (nick, text) => heard.push([nick, text]), { log: quiet, timing });
  t.after(() => c.stop(0));
  c.start();
  await until(() => c.connected);
  b.send(":p!cho@ppy.sh PRIVMSG #osu :!r\r\n:p!cho@ppy.sh PRIVMSG someone_else :!r\r\n:some_bot!cho@ppy.sh PRIVMSG some_bot :!r");
  b.send("PING :cho.ppy.sh\r\n:p!cho@ppy.sh PRIVMSG some_bot :!r");
  await until(() => heard.length > 0 && b.got.includes("PONG :cho.ppy.sh"));
  assert.deepEqual(b.got.slice(0, 3), ["PASS pw", "NICK some_bot", "USER some_bot 0 * :some_bot"]);
  assert.deepEqual(heard, [["p", "!r"]]);
});

test("replies keep their pace, and stop() sends the ones still queued", async (t) => {
  const b = await bancho(t);
  const c = new BanchoClient(b.account, () => undefined, { log: quiet, timing: { ...timing, sendGapMs: 50 } });
  c.start();
  await until(() => c.connected);
  const from = Date.now();
  for (let i = 0; i < 5; i++) c.say("p", `line ${i}`);
  await c.stop();
  assert.ok(Date.now() - from >= 190, "too fast");
  await until(() => b.got.includes("QUIT :bye"));
  assert.deepEqual(b.sent(), [0, 1, 2, 3, 4].map((i) => `PRIVMSG p :line ${i}`));
});

test("comes back after a cut, without the replies that waited too long", async (t) => {
  const b = await bancho(t);
  const c = new BanchoClient(b.account, () => undefined, { log: quiet, timing: { ...timing, retryMinMs: 150, staleMs: 80 } });
  t.after(() => c.stop(0));
  c.start();
  await until(() => c.connected);
  b.drop();
  await until(() => !c.connected);
  c.say("p", "old");
  await until(() => c.connected);
  c.say("p", "new");
  await until(() => b.sent().length > 0);
  assert.deepEqual(b.sent(), ["PRIVMSG p :new"]);
});

test("a refused login is tried again soon, then less often", async (t) => {
  const b = await bancho(t, ":cho.ppy.sh 464 some_bot :Bad authentication token.\r\n");
  const c = new BanchoClient(b.account, () => undefined, { log: quiet, timing });
  t.after(() => c.stop(0));
  c.start();
  await until(() => b.logins() === 2);
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(b.logins(), 2);
  await until(() => b.logins() === 3);
  assert.equal(c.connected, false);
});

test("a reply is one line of at most LINE_MAX characters", () => {
  assert.equal(ircText("a\r\nQUIT"), "a QUIT");
  assert.equal(ircText("x".repeat(600)).length, LINE_MAX);
});

async function running(t: TestContext, backend: Partial<Backend>, options: Partial<ConstructorParameters<typeof ChatBot>[0]> = {}) {
  const b = await bancho(t);
  const answered: Answered[] = [];
  const bot = new ChatBot({ account: b.account, backend: { ...demo, ...backend }, log: quiet, timing, onAnswer: (a) => answered.push(a), ...options });
  t.after(() => bot.stop(0));
  bot.start();
  await until(() => bot.connected);
  return { b, bot, answered, ask: (text: string, nick = "p") => b.send(`:${nick}!cho@ppy.sh PRIVMSG some_bot :${text}`) };
}

test("the bot answers a command once, leaves chat alone, and reports what it did", async (t) => {
  const { b, answered, ask } = await running(t, {});
  ask("hi there");
  ask("!r");
  ask("!r");
  await until(() => answered.length === 1);
  await until(() => b.sent().length === 1);
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(b.sent().length, 1);
  assert.match(b.sent()[0], /^PRIVMSG p :\[https:\/\/osu\.ppy\.sh\/beatmaps\/\d+ /);
  assert.deepEqual([answered[0].command, answered[0].outcome, answered[0].who.nick], ["r", "ok", "p"]);
});

test("a slow answer is announced once, a quick one isn't", async (t) => {
  const slow = async () => {
    await new Promise((r) => setTimeout(r, 150));
    return demo.recommend({ nick: "p", notes: {} }, { list: "best", mods: "", filters: {}, previous: null });
  };
  const { b, answered, ask } = await running(t, { recommend: slow }, { noticeMs: 40 });
  ask("!help", "quick");
  ask("!r");
  await until(() => answered.length === 2 && b.sent().length === 3);
  const lines = b.sent().filter((l) => l.startsWith("PRIVMSG p "));
  assert.match(lines[0], /On it/);
  assert.match(lines[1], /beatmaps/);
});

test("a failure is an apology without the details", async (t) => {
  const { b, answered, ask } = await running(t, { recommend: () => Promise.reject(new Error("secret host is down")) });
  ask("!r");
  await until(() => b.sent().length === 1);
  assert.equal(b.sent()[0], "PRIVMSG p :Something went wrong on our side. Try again in a minute.");
  assert.equal(answered[0].outcome, "error");
});

test("nothing is answered while the bot isn't the active one", async (t) => {
  let active = false;
  const { b, answered, ask } = await running(t, {}, { active: () => active });
  ask("!help", "early");
  await new Promise((r) => setTimeout(r, 40));
  active = true;
  ask("!help", "later");
  await until(() => answered.length === 1 && b.sent().length === 1);
  assert.match(b.sent()[0], /^PRIVMSG later /);
});
