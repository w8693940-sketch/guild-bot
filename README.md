# Hypixel guild bot

A small Node.js service that combines Mineflayer, Discord.js, the official Hypixel public API, SQLite, and an HTTP health endpoint. Run one instance for one Minecraft account and one Discord guild.

## Requirements

- Node.js 20 or newer (use the current Node LTS offered by Wispbyte)
- A Microsoft account that owns Minecraft Java Edition
- A Discord application and bot, with the **Server Members Intent** not required; enable **Message Content Intent** in the Discord developer portal for the chat bridge
- A Hypixel API key and a Hypixel guild UUID

Hypixel's public API provides player and guild snapshots. It does not provide an official live guild chat websocket, and guild member records do not include usernames. Membership changes are therefore detected by periodic API snapshots, then UUIDs are resolved before an announcement. The initial poll seeds the local snapshot without announcing the whole guild. Online/offline announcements are emitted only for explicit recognized system chat lines. `/top` and `!top` report unavailable because the public API has no general player leaderboard endpoint suitable for this bot. Winstreak is deliberately omitted because the profile endpoint does not expose a dependable current BedWars winstreak. If the API omits a statistic, it is displayed as unavailable rather than inferred.

## Install locally

1. Copy `.env.example` to `.env` and fill in the values below. Keep `.env`, `auth/`, and `data/` private.
2. Install dependencies with `npm ci`.
3. Register Discord slash commands with `npm run register-commands`.
4. Start with `npm start`.
5. For standard login, open the printed Microsoft URL on any device and enter the printed device code. The password is never requested or logged. Mineflayer stores refresh credentials under `AUTH_CACHE_DIR`; persist this directory across restarts and restrict access to it. Alternatively, import a launcher token export with `npm run import-minecraft-token`; the prompt accepts a one-account export file or hidden one-line token entry. The token is written only to the local auth cache, never to `.env` or logs. Refresh-token imports can refresh after expiry; access-token-only imports work only until the access token expires, then need a new token or device-code sign-in.

The bot sends guild chat with Hypixel's `/gc` command, so the Minecraft account must already be in the configured guild and allowed to speak. Do not configure a public Discord channel for the bridge unless its members are trusted to send messages as the Minecraft account.

## Configuration

Set these in `.env`:

| Variable | Purpose |
| --- | --- |
| `DISCORD_TOKEN` | Discord bot token |
| `DISCORD_CLIENT_ID` | Discord application ID |
| `DISCORD_GUILD_ID` | Server where slash commands are registered |
| `DISCORD_CHANNEL_ID` | Channel bridged to guild chat |
| `HYPIXEL_API_KEY` | Hypixel API key (sent only in the API-Key request header) |
| `URCHIN_API_KEY` | Urchin API key for `!tags [player]` lookups |
| `MINECRAFT_USERNAME` | Java account's in-game username |
| `MINECRAFT_AUTH_USERNAME` | Optional stable auth-cache identifier; for token imports, set this to the same value entered in the importer |
| `MINECRAFT_AUTH_TITLE` | Optional Microsoft OAuth client ID; overrides the value saved with an imported token |
| `MINECRAFT_AUTH_FLOW` | Optional auth flow (`msal` or `live`); overrides imported-token metadata |
| `MINECRAFT_ENABLED` | Set `false` to disable Minecraft |
| `GUILD_ID` | Hypixel guild UUID (API membership snapshot) |
| `PORT` | Health endpoint port, default `3000` |
| `DATABASE_PATH` | SQLite database path, default `./data/bot.sqlite` |
| `AUTH_CACHE_DIR` | Persistent Mineflayer Microsoft auth cache, default `./auth` |
| `MINECRAFT_HOST` / `MINECRAFT_VERSION` | Server and protocol; defaults `mc.hypixel.net` and `1.8.9` |
| `COMMAND_COOLDOWN_MS` | General per-player cooldown, default 5000 |
| `COMPARE_COOLDOWN_MS` / `TOP_COOLDOWN_MS` | Special command cooldowns, defaults 10000 and 60000 |
| `STATS_CACHE_TTL_MS` | Player stat cache lifetime, default 60000 |
| `GUILD_POLL_INTERVAL_MS` | Membership snapshot interval, default 300000 |
| `MC_TO_DISCORD` / `DISCORD_TO_MC` | Independently enable each bridge direction |
| `ONLINE_JOIN_MESSAGE`, `ONLINE_LEAVE_MESSAGE` | Templates for recognized status messages; use `{player}` |
| `GUILD_JOIN_MESSAGE`, `GUILD_LEAVE_MESSAGE` | Templates for membership changes; use `{player}` |

The bot reads only guild formatted chat lines (`Guild > Name: message`), ignores its own commands, Discord bots, and mentions, and truncates bridge output to chat-safe lengths. Discord `/botstatus` is administrator-only. Keep slash commands in a private or trusted server because stat commands can consume API quota.

## Commands

In Minecraft guild chat: `!bedwars [player]`, `!bw [player]`, `!skywars [player]`, `!sw [player]`, `!duels [player]`, `!stats [player]`, `!level [player]`, `!tags [player]`, `!compare player1 player2`, `!top bedwars|skywars`, `!help`. Leaving off the player uses the command sender. Replies are kept compact (for BedWars: stars, FKDR, and WLR); the bot sends them with Hypixel's `/gc` command.

Discord slash commands: `/bedwars player`, `/skywars player`, `/duels player`, `/stats player`, `/level player`, `/tags player`, `/compare player1 player2`, `/top game`, `/help`, `/botstatus`.

## Wispbyte deployment

Create a Node.js server using Node 20+ and set its startup command to `npm start`. Upload the source and `package-lock.json`; install with `npm ci` in the server console. Configure environment variables in the host panel rather than uploading `.env`. Attach persistent storage for both `./auth` and `./data`, or set `AUTH_CACHE_DIR` and `DATABASE_PATH` to the host's persistent paths. Allow outbound HTTPS to Microsoft, Mojang, Hypixel, and Discord, and expose the configured `PORT` for the host's health check. Use Wispbyte's restart-on-crash feature; PM2 is unnecessary for a managed game host.

`GET /health` returns connection state, API state, uptime, and process RSS. It does not return tokens or credentials.

To switch Minecraft accounts, stop the bot, run `npm run logout-minecraft` (or remove only the configured auth cache in the host file manager), change `MINECRAFT_USERNAME`, then start and complete device login or import that account's token again. This removes cached authentication, so confirm the auth directory path first.

Imported tokens must match the Microsoft OAuth client and flow used to issue them. In `live` flow, the importer validates and rotates a refresh token using the Xbox MBI scope expected by Mineflayer. In `msal` flow, it exchanges refresh tokens with `XboxLive.signin` and stores the resulting MSAL cache; the client must permit that scope. If a full export includes `client_id` and scope/flow metadata, the importer reads those values. For a raw token or export without that metadata, enter the actual issuing client ID and flow; the importer does not guess. Access-token-only imports are temporary and require an access token meant for Xbox sign-in. Some launcher exports use an unsupported client, scope, or token audience; if login fails, use the standard device-code login instead.

## Tests and operational notes

Run `npm test` for offline tests covering parsing, cooldowns, stat formatting, recognized system messages, and bridge formatting. These tests use no live Minecraft, Discord, or Hypixel credentials. Live connections require working credentials and account/server permissions.

SQLite stores stats cache rows, command usage, guild membership snapshots, online states, and a seed marker. It never stores Microsoft tokens. Hypixel raw API fields are normalized only when available; missing counters are rendered as zero and unavailable ratios as `—`.
