/**
 * The bot: an osu! account's private messages in, one line back for each command. It never writes first, never joins a
 * channel, and leaves messages that aren't commands alone.
 */
import { type Asker, type Backend, ChatError } from "./backend.ts";
import { BanchoClient, type ClientOptions, type IrcAccount } from "./client.ts";
import { Commands } from "./commands.ts";
import { consoleLog, errorText } from "./log.ts";
import { type Message, readMessage } from "./parse.ts";

/** A player's next command is read this long after their last one, and never before that one is answered. */
const PER_PLAYER_MS = 1_500;
/** An answer that takes longer than this gets a line saying it's coming: osu! has no typing indicator, and no edits. */
const NOTICE_MS = 2_500;
/** Answers worked on at once. */
const AT_ONCE = 3;
const KEEP = 5_000;

/** One command, once it's answered. */
export interface Answered {
  at: Date;
  who: Asker;
  command: Message["kind"];
  /** `user-error`: the player was told what to do differently. `error`: something broke. */
  outcome: "ok" | "user-error" | "error";
  ms: number;
}

export interface BotOptions extends ClientOptions {
  account: IrcAccount;
  backend: Backend;
  /** A page about the player, for `!help`. */
  pageOf?: (username: string) => string | null;
  /** While it says false, messages are ignored: for a deploy with two processes connected. */
  active?: () => boolean;
  /** Called as work on an answer starts; what it returns is called when the reply is queued. */
  working?: () => () => void;
  /** How long an answer may take before the player is told it's coming. Default 2.5 s. */
  noticeMs?: number;
  /** Every command answered, for usage figures. What the player wrote isn't in it. */
  onAnswer?: (a: Answered) => void;
}

export class ChatBot {
  readonly #client: BanchoClient;
  readonly #commands: Commands;
  readonly #options: BotOptions;
  readonly #lastAsk = new Map<string, number>();
  /** The players being answered, each with a call that tells them so (once; later calls do nothing). */
  readonly #answering = new Map<string, () => void>();
  #free = AT_ONCE;
  readonly #waiting: (() => void)[] = [];

  constructor(options: BotOptions) {
    this.#options = options;
    this.#commands = new Commands(options.backend, options.pageOf);
    this.#client = new BanchoClient(options.account, (nick, text) => this.#heard(nick, text), options);
  }

  start(): void {
    this.#client.start();
  }

  /** Sends the replies still queued, then leaves. */
  stop(drainMs?: number): Promise<void> {
    return this.#client.stop(drainMs);
  }

  /** Whether an answer is being worked on. */
  get busy(): boolean {
    return this.#answering.size > 0;
  }

  get connected(): boolean {
    return this.#client.connected;
  }

  #heard(nick: string, text: string): void {
    if (this.#options.active?.() === false) return;
    const message = readMessage(text);
    if (!message) return;
    const player = nick.toLowerCase();
    const now = Date.now();
    if (now - (this.#lastAsk.get(player) ?? 0) < PER_PLAYER_MS) return;
    // Asking again while the first one is worked on: say that it is, rather than nothing.
    const notice = this.#answering.get(player);
    if (notice) return notice();
    this.#lastAsk.delete(player);
    this.#lastAsk.set(player, now);
    if (this.#lastAsk.size > KEEP) this.#lastAsk.delete(this.#lastAsk.keys().next().value!);
    let told = false;
    const tell = () => {
      if (told) return;
      told = true;
      this.#client.say(nick, "On it, this one takes a few seconds…");
    };
    this.#answering.set(player, tell);
    const timer = setTimeout(tell, this.#options.noticeMs ?? NOTICE_MS);
    const done = this.#options.working?.();
    void this.#answer(nick, message, () => clearTimeout(timer)).finally(() => {
      this.#answering.delete(player);
      done?.();
    });
  }

  async #answer(nick: string, message: Message, ready: () => void): Promise<void> {
    const log = this.#options.log ?? consoleLog;
    const who: Asker = { nick, notes: {} };
    const at = new Date();
    let outcome: Answered["outcome"] = message.kind === "unknown" ? "user-error" : "ok";
    let reply: string;
    if (this.#free > 0) this.#free--;
    else await new Promise<void>((r) => this.#waiting.push(r));
    try {
      reply = await this.#commands.answer(who, message);
    } catch (e) {
      if (e instanceof ChatError) {
        outcome = "user-error";
        reply = e.message;
      } else {
        outcome = "error";
        log.warn("irc answer failed", { nick, error: errorText(e) });
        reply = "Something went wrong on our side. Try again in a minute.";
      }
    } finally {
      // The next one waiting takes over this place.
      const next = this.#waiting.shift();
      if (next) next();
      else this.#free++;
    }
    ready();
    this.#client.say(nick, reply);
    const answered: Answered = { at, who, command: message.kind, outcome, ms: Date.now() - at.getTime() };
    log.info("irc answered", { nick, command: answered.command, outcome, ms: answered.ms });
    try {
      this.#options.onAnswer?.(answered);
    } catch (e) {
      log.warn("irc onAnswer failed", { error: errorText(e) });
    }
  }
}
