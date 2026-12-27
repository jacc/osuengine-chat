/** Talk to the bot in the terminal, with no osu! account: `pnpm try`, then `!r`, `!with HDDT`, `!like`… */
import readline from "node:readline";
import { ChatError, Commands, readMessage } from "../src/index.ts";
import { demo } from "./backend.ts";

const commands = new Commands(demo, (name) => `https://osuengine.com/u/${encodeURIComponent(name)}`);
console.log("Type a command (!help lists them). Ctrl+D leaves.");
for await (const line of readline.createInterface({ input: process.stdin })) {
  const message = readMessage(line);
  if (!message) continue;
  const reply = await commands.answer({ nick: "you", notes: {} }, message).catch((e: unknown) => {
    if (e instanceof ChatError) return e.message;
    throw e;
  });
  console.log(`> ${reply}`);
}
