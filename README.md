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

You need [Bun](https://bun.sh) 1.3 or later, and [Rust](https://rustup.rs) for the desktop app.

```bash
bun install
```

Then, each in its own terminal:

```bash
bun run dev:server    # http://localhost:4000 (GET /health)
bun run dev:web       # http://localhost:3000
bun run dev:desktop   # desktop window showing the web app; start dev:web first
```

Run the tests:

```bash
bun test
```

To change the icon, replace `assets/icon.png` and run `bun run icons` (macOS).

## License

[MIT](LICENSE)
