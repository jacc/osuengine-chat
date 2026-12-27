/** Where the bot's own events go. Never handed the password or what a player wrote. */
export interface Log {
  debug(message: string, fields?: Record<string, unknown>): void;
  info(message: string, fields?: Record<string, unknown>): void;
  warn(message: string, fields?: Record<string, unknown>): void;
  error(message: string, fields?: Record<string, unknown>): void;
}

const line = (level: string, message: string, fields?: Record<string, unknown>) =>
  `${new Date().toISOString()} ${level} ${message}${fields && Object.keys(fields).length ? ` ${JSON.stringify(fields)}` : ""}`;

export const consoleLog: Log = {
  debug: () => undefined,
  info: (m, f) => console.log(line("info", m, f)),
  warn: (m, f) => console.error(line("warn", m, f)),
  error: (m, f) => console.error(line("error", m, f)),
};

export const errorText = (e: unknown): string => (e instanceof Error ? e.message : String(e));
