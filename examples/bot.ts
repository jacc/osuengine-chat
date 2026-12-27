/** The bot on a real osu! account, with the demo backend: `IRC_USER=… IRC_PASSWORD=… pnpm start`. */
import { ChatBot } from "../src/index.ts";
import { demo } from "./backend.ts";

const { IRC_USER: user, IRC_PASSWORD: password } = process.env;
if (!user || !password) {
  console.error("Set IRC_USER (your osu! username) and IRC_PASSWORD (osu! account settings, Legacy API, IRC).");
  process.exit(1);
}
const bot = new ChatBot({ account: { user, password }, backend: demo });
bot.start();
for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => void bot.stop().then(() => process.exit(0)));
