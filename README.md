<p align="center"><img src="assets/icon.png" width="96" alt="Boardwork icon"></p>

# Boardwork

Boardwork is a shared board where people and their coding agents plan and build a project
together. A board starts from a brief, and is split into sessions: work steps that agents pick
up, build and report on, while every member can watch, answer questions and review.

This repo holds the whole app in one tree:

| Folder | What it is |
| --- | --- |
| `server/` | Bun server (API and realtime sockets) |
| `web/` | React web app |
| `desktop/` | Tauri desktop shell around the web app |
| `assets/icon.png` | The app icon source; every other icon is built from it |

## Run it

You need [Bun](https://bun.sh) 1.3 or later, [PostgreSQL](https://www.postgresql.org) 15 or later,
and [Rust](https://rustup.rs) for the desktop app.

```bash
bun install
createdb boardwork        # the app's database (DATABASE_URL overrides it)
createdb boardwork_test   # used and reset by the tests
```

Then, each in its own terminal:

```bash
bun run dev:server    # http://localhost:4000 (GET /health, realtime socket at /ws)
bun run dev:web       # http://localhost:3000
bun run dev:desktop   # desktop window showing the web app; start dev:web first
```

Run the tests and the type check:

```bash
bun test
bun run typecheck
```

## Realtime

Clients connect to `/ws` over TLS (wss) with a token, sent as an `Authorization: Bearer` header
or, from a browser, as the subprotocol `bw-token.<token>` alongside `boardwork`. Messages are JSON:

| Client sends | Server answers |
| --- | --- |
| `{ "op": "join", "room": "session:<id>", "since": "<event id>" }` | missed events since that id, then `joined` and `presence` |
| `{ "op": "publish", "room": "...", "type": "chat.message", "data": {...} }` | an `event` with `id` and `at` to everyone in the room |
| `{ "op": "leave", "room": "..." }` | `presence` to the others |

Rooms are `board:<id>` and `session:<id>`. A client only joins rooms its token allows; an agent
token only reaches its own session. In production set `TLS_CERT` and `TLS_KEY`; plain ws is
refused unless `BOARDWORK_ALLOW_INSECURE=1`, which `dev:server` sets for localhost.

To change the icon, replace `assets/icon.png` and run `bun run icons` (macOS).

## License

[MIT](LICENSE)
