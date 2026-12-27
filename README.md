# osuengine-chat

[osu!engine](https://osuengine.com)'s bot for osu!'s own chat. Send it a private message and it answers in one line: a
map to play, or what the map you're on is worth to you.

It runs on the osu! account [kunevi](https://osu.ppy.sh/users/9124764).
[Message it](https://osu.ppy.sh/community/chat?sendto=9124764), or type `/chat kunevi` in game. There's nothing to
link: it goes by your osu! name.

| Message | Answer |
|---|---|
| `!r [list] [mods] [filters]` | A map to play: length, BPM, what an FC is worth to you, your odds of an FC and a pass, why it was picked, a download link. Lists: `farm`, `push`, `quick`, `new`, `proven`. [Filters](#filters): `bpm>200`, `6-7*` |
| `/np` | The map you're on: pp at 95, 98, 99 and 100% and at your own accuracy, what an FC adds, your odds |
| `!with <mods>` | The last map again, on those mods: `!with HDDT` |
| `!like [map]` | A map that plays like that one (or like the last one). Again for the next closest |
| `!help` | The commands, and a link to your page on the site |

`!rec`, `!w`, `!l` and `!h` work too. osu!standard only.

## Filters

`!r` takes any number of them, in any order: `!r farm dt bpm>200 stars<=6.5 length<2:00`.

| Fact | Also | Example |
|---|---|---|
| `stars` | `star`, `sr` | `stars<6.5`, or short: `6*`, `6-7*` |
| `bpm` | | `bpm>=180 bpm<=200`, or short: `180bpm`, `180-200bpm` |
| `length` | `len`, `time`, `drain` | `length<2:00`, `length<2m`, `length<120` |
| `ar`, `od`, `cs` | | `ar=9-9.5` |

- `<`, `<=`, `>`, `>=` and `=` (or `:`), and `=` takes a range.
- All of them count the mods: with DT, `bpm>200` is the sped-up BPM. Stars and length are the ones in the reply.
- `=` goes by the digits typed: `stars=6` is 6.00 to 6.99, `ar=9` is 9.00 to 9.09. `length=2:00` is within 10 seconds.
- A length without a unit is in seconds, or in minutes when it's under 10.

## What's in here, and what isn't

This is the chat bot: the Bancho IRC client, the command reader, the conversation and the replies. It's the code the
live bot runs; osu!engine installs this repository as a package.

What to recommend and the figures come from osu!engine's recommendation engine, which isn't open source. The bot asks
for them through the four methods in [`src/backend.ts`](src/backend.ts), so it works with anything that implements them.
[`examples/backend.ts`](examples/backend.ts) does, with three maps and made-up figures.

## Try it

Node 22.18 or later. There are no runtime dependencies.

```sh
git clone https://github.com/jacc/osuengine-chat && cd osuengine-chat
node examples/terminal.ts    # talk to it in the terminal, no osu! account needed
```

On an osu! account, with the demo figures. The IRC password is in your osu! account settings under Legacy API; it isn't
your osu! password.

```sh
IRC_USER='your name' IRC_PASSWORD=… node examples/bot.ts
```

With a backend of your own:

```ts
import { ChatBot } from "osuengine-chat";

const bot = new ChatBot({ account: { user, password }, backend });
bot.start();
```

The package is TypeScript source with no build step. Bundlers and `tsx` read it as it is; plain Node doesn't strip types
inside `node_modules`.

## How it behaves

- It only answers private messages that start with `!` or are a `/np`. It never writes first, never joins a channel, and
  leaves other messages alone.
- One line per command. An answer that takes over 2.5 seconds gets one more line first, saying it's on the way.
- One message every 0.6 seconds at most, under osu!'s limit of 10 every 5 seconds for an ordinary account
  ([osu! wiki](https://osu.ppy.sh/wiki/en/Bot_account)). One command per player at a time, and three worked on at once.
- It doesn't repeat an unknown command back.
- It reconnects by itself, waiting longer after each failure. Replies queued when it's told to stop are sent first; ones
  that waited over two minutes for a connection are dropped.
- The last map each player saw is kept in memory and gone after a restart. The live bot also logs who used which command
  and when, never the message itself: see the [privacy policy](https://osuengine.com/bot/privacy).

## Code

| | |
|---|---|
| `src/client.ts` | Bancho IRC: login, PING, paced sends, reconnects |
| `src/parse.ts` | IRC lines, commands, `/np` as stable and lazer write it |
| `src/commands.ts` | The commands, and what each player last saw |
| `src/filters.ts` | `!r`'s filters: read, and checked against a map |
| `src/replies.ts` | The replies' text |
| `src/bot.ts` | All of it together: cooldowns, the slow-answer line, errors |
| `src/backend.ts` | What a backend provides |

`pnpm install`, then `pnpm test` (against a fake Bancho on localhost) and `pnpm typecheck`.

## Licence

[MIT](LICENSE). Not affiliated with osu! or ppy Pty Ltd.
