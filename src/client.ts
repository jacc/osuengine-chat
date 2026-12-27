/**
 * A small client for Bancho's IRC (irc.ppy.sh:6667, plain text), private messages only: it logs in with the account's
 * IRC password, answers PINGs, hands private messages on, and sends replies through a paced queue, since Bancho limits
 * how fast an account may send. It reconnects on its own, slower after each failure.
 */
import net from "node:net";
import { consoleLog, errorText, type Log } from "./log.ts";
import { ircNick, nickOf, parseLine } from "./parse.ts";

export interface IrcAccount {
  /** Default irc.ppy.sh:6667. */
  host?: string;
  port?: number;
  /** The osu! username (spaces are fine). */
  user: string;
  /** The account's IRC password (osu! account settings, Legacy API), not its osu! password. Never logged. */
  password: string;
}

/** Between two messages sent: an ordinary account may send 10 private messages every 5 seconds. */
const SEND_GAP_MS = 600;
/** Replies waiting past this many are dropped, the oldest first: a flood shouldn't pile up minutes of backlog. */
const QUEUE_MAX = 60;
/** A reply that waited this long (the connection was down) isn't sent any more: the player has moved on. */
const STALE_MS = 2 * 60_000;
/** The longest reply, in characters. osu!'s website takes 450 at most. */
export const LINE_MAX = 420;
/** Silence before we PING the server, and before we give the connection up. */
const IDLE_PING_MS = 90_000;
const IDLE_DEAD_MS = 240_000;
const RETRY_MIN_MS = 5_000;
const RETRY_MAX_MS = 5 * 60_000;
/** A connection that lasted this long was a good one: the next retry is quick again. */
const STABLE_MS = 60_000;
/** After a refused login. It can pass (a login too soon after the last), so the first wait is short. */
const RETRY_AUTH_MIN_MS = 30_000;
const RETRY_AUTH_MAX_MS = 15 * 60_000;

/** One line for IRC: no line breaks, at most LINE_MAX characters. */
export const ircText = (s: string) => {
  const t = s.replace(/[\r\n]+/g, " ").trim();
  return t.length > LINE_MAX ? `${t.slice(0, LINE_MAX - 1)}…` : t;
};

export interface ClientOptions {
  log?: Log;
  /** For tests. */
  timing?: Partial<{ sendGapMs: number; staleMs: number; retryMinMs: number; retryAuthMinMs: number }>;
}

export class BanchoClient {
  readonly #account: Required<IrcAccount>;
  readonly #onMessage: (nick: string, text: string) => void;
  readonly #log: Log;
  readonly #timing: Required<NonNullable<ClientOptions["timing"]>>;
  /** Our own nick, as we wrote it and as Bancho greeted us. */
  readonly #me = new Set<string>();
  #socket: net.Socket | null = null;
  #buffer = "";
  #stopped = true;
  #readyAt: number | null = null;
  #retryMs: number;
  #retryAuthMs: number;
  #retryTimer: NodeJS.Timeout | null = null;
  #idleTimer: NodeJS.Timeout | null = null;
  #sendTimer: NodeJS.Timeout | null = null;
  #lastHeard = 0;
  #lastSent = 0;
  #outbox: { line: string; at: number }[] = [];

  /** `onMessage`: a private message to the account. Channels are never joined. */
  constructor(account: IrcAccount, onMessage: (nick: string, text: string) => void, options: ClientOptions = {}) {
    this.#account = { host: "irc.ppy.sh", port: 6667, ...account };
    this.#onMessage = onMessage;
    this.#log = options.log ?? consoleLog;
    this.#timing = { sendGapMs: SEND_GAP_MS, staleMs: STALE_MS, retryMinMs: RETRY_MIN_MS, retryAuthMinMs: RETRY_AUTH_MIN_MS, ...options.timing };
    this.#retryMs = this.#timing.retryMinMs;
    this.#retryAuthMs = this.#timing.retryAuthMinMs;
    this.#me.add(ircNick(account.user).toLowerCase());
  }

  start(): void {
    if (!this.#stopped) return;
    this.#stopped = false;
    this.#idleTimer = setInterval(() => this.#idle(), 30_000);
    this.#connect();
  }

  /** Sends what's still queued, for `drainMs` at most, then leaves. */
  async stop(drainMs = 8_000): Promise<void> {
    const until = Date.now() + drainMs;
    while (this.connected && this.#outbox.length && Date.now() < until) await new Promise((r) => setTimeout(r, 25));
    if (this.#outbox.length) this.#log.warn("irc stopped with replies unsent", { n: this.#outbox.length });
    this.#stopped = true;
    if (this.#retryTimer) clearTimeout(this.#retryTimer);
    if (this.#idleTimer) clearInterval(this.#idleTimer);
    if (this.#sendTimer) clearTimeout(this.#sendTimer);
    this.#retryTimer = this.#idleTimer = this.#sendTimer = null;
    this.#outbox = [];
    const s = this.#socket;
    this.#socket = null;
    this.#readyAt = null;
    if (!s || s.destroyed) return;
    await new Promise<void>((resolve) => {
      const done = () => {
        s.destroy();
        resolve();
      };
      s.write("QUIT :bye\r\n", () => setTimeout(done, 200));
      setTimeout(done, 2_000).unref();
    });
  }

  /** Queues a private message to `nick`. */
  say(nick: string, text: string): void {
    const t = ircText(text);
    if (!t || !nick || /\s/.test(nick)) return;
    this.#outbox.push({ line: `PRIVMSG ${nick} :${t}`, at: Date.now() });
    const over = this.#outbox.length - QUEUE_MAX;
    if (over > 0) {
      this.#outbox.splice(0, over);
      this.#log.warn("irc queue full, dropped the oldest replies", { n: over });
    }
    this.#flush();
  }

  get connected(): boolean {
    return this.#readyAt != null;
  }

  #connect(): void {
    if (this.#stopped) return;
    const { host, port, user, password } = this.#account;
    const s = net.connect({ host, port });
    this.#socket = s;
    this.#buffer = "";
    this.#readyAt = null;
    this.#lastHeard = Date.now();
    s.setEncoding("utf8");
    s.setNoDelay(true);
    s.on("connect", () => {
      const nick = ircNick(user);
      s.write(`PASS ${password}\r\nNICK ${nick}\r\nUSER ${nick} 0 * :${nick}\r\n`);
    });
    s.on("data", (chunk: string) => this.#socket === s && this.#data(chunk));
    s.on("error", (e) => this.#log.warn("irc connection error", { error: errorText(e) }));
    s.on("close", () => {
      if (this.#socket !== s) return;
      this.#socket = null;
      const upMs = this.#readyAt == null ? 0 : Date.now() - this.#readyAt;
      this.#readyAt = null;
      if (this.#stopped || this.#retryTimer) return;
      if (upMs >= STABLE_MS) this.#retryMs = this.#timing.retryMinMs;
      const wait = this.#retryMs;
      this.#retryMs = Math.min(this.#retryMs * 2, RETRY_MAX_MS);
      this.#log.warn("irc disconnected", { upS: Math.round(upMs / 1000), retryInS: Math.round(wait / 1000) });
      this.#retry(wait);
    });
  }

  #retry(ms: number): void {
    // Up to a fifth longer, so bots cut off by the same Bancho restart don't all come back at once.
    this.#retryTimer = setTimeout(() => {
      this.#retryTimer = null;
      this.#connect();
    }, ms * (1 + Math.random() / 5));
  }

  #idle(): void {
    const s = this.#socket;
    if (!s) return;
    const quiet = Date.now() - this.#lastHeard;
    if (quiet > IDLE_DEAD_MS) {
      this.#log.warn("irc went quiet, reconnecting");
      s.destroy();
    } else if (quiet > IDLE_PING_MS) s.write("PING :keepalive\r\n");
  }

  /** Sends the next reply once the gap since the last one has passed, and comes back while there are more. */
  #flush(): void {
    if (this.#sendTimer || this.#readyAt == null) return;
    const stale = Date.now() - this.#timing.staleMs;
    const fresh = this.#outbox.filter((o) => o.at >= stale);
    if (fresh.length < this.#outbox.length) this.#log.warn("irc dropped replies that waited too long", { n: this.#outbox.length - fresh.length });
    this.#outbox = fresh;
    if (!fresh.length) return;
    const wait = this.#lastSent + this.#timing.sendGapMs - Date.now();
    if (wait <= 0) {
      this.#lastSent = Date.now();
      this.#socket?.write(`${this.#outbox.shift()!.line}\r\n`);
    }
    if (this.#outbox.length)
      this.#sendTimer = setTimeout(() => {
        this.#sendTimer = null;
        this.#flush();
      }, wait > 0 ? wait : this.#timing.sendGapMs);
  }

  #data(chunk: string): void {
    this.#lastHeard = Date.now();
    this.#buffer += chunk;
    let nl: number;
    while ((nl = this.#buffer.indexOf("\n")) >= 0) {
      const raw = this.#buffer.slice(0, nl).replace(/\r$/, "");
      this.#buffer = this.#buffer.slice(nl + 1);
      if (raw) this.#line(raw);
    }
    // A line with no end in sight: drop it rather than grow without bound.
    if (this.#buffer.length > 64_000) this.#buffer = "";
  }

  #line(raw: string): void {
    const l = parseLine(raw);
    if (!l) return;
    switch (l.command) {
      case "PING":
        this.#socket?.write(`PONG :${l.params[0] ?? ""}\r\n`);
        return;
      case "001":
        this.#readyAt = Date.now();
        this.#retryAuthMs = this.#timing.retryAuthMinMs;
        if (l.params[0]) this.#me.add(ircNick(l.params[0]).toLowerCase());
        this.#log.info("irc connected", { as: this.#account.user });
        this.#flush();
        return;
      // The player isn't on Bancho. Not sent again: osu! still delivers it to the website and lazer.
      case "401":
        this.#log.debug("irc: the player isn't on Bancho");
        return;
      case "464": {
        const wait = this.#retryAuthMs;
        this.#retryAuthMs = Math.min(wait * 2, RETRY_AUTH_MAX_MS);
        this.#log.error("irc login refused: check the username and the IRC password", { retryInS: Math.round(wait / 1000) });
        if (this.#retryTimer) clearTimeout(this.#retryTimer);
        this.#retry(wait);
        this.#socket?.destroy();
        return;
      }
      case "PRIVMSG": {
        const [target, text] = l.params;
        const nick = nickOf(l.prefix);
        if (!target || text == null || !nick) return;
        // Channels, and anything else not sent to us; and never ourselves.
        if (!this.#me.has(ircNick(target).toLowerCase()) || this.#me.has(nick.toLowerCase())) return;
        this.#onMessage(nick, text);
        return;
      }
    }
  }
}
