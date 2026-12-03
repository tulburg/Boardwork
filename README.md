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
| `packages/ui/` | Design system: tokens, fonts and components ([docs](docs/design-system.md)) |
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
bun run dev:web       # http://localhost:3000, design system reference at /ui
bun run dev:desktop   # desktop window showing the web app; start dev:web first
```

Run the tests and the type check:

```bash
bun test
bun run typecheck
```

## Desktop app

The desktop app is a window around the web app, so it signs in the same way. It loads
`BOARDWORK_WEB_URL` (default `http://localhost:3000`).

- Links: `boardwork://board/<id>` and `boardwork://session/<id>` open that board or session in the
  app. The web app shows an "Open in the desktop app" link on board and session pages.
- Artifacts open in their own window. In a browser they open in a new tab.
- Notifications show as system notifications. In a browser they use the browser's notifications.

Links only reach a bundled app, so build one:

```
bun run bundle:desktop   # desktop/target/debug/bundle/macos/Boardwork.app
```

Open the bundle once so macOS registers the `boardwork://` scheme. Run it with `BOARDWORK_SMOKE=1`
to show a test notification and a test artifact window. Web app hosts other than localhost must
be added to `remote.urls` in `desktop/capabilities/default.json`.

## Sign-in and tokens

Users sign in with GitHub through a GitHub App. Register one at github.com/settings/apps/new
with the callback `https://<server>/auth/github/callback`, no webhook, no permissions (sign-in
reads only the public profile) and "Any account" so everyone can sign in. Then put its client ID
and a client secret in `.env` at the repo root (git ignores it) as `GITHUB_CLIENT_ID` and
`GITHUB_CLIENT_SECRET`, with `PUBLIC_URL` (the server's URL) and `WEB_URL` (where to land after
sign-in). Signing in sets an HttpOnly, Secure `bw_token` cookie.

After signing in, a user pairs their personal agent (S-29) before writing a brief: the Agent
page makes a one-time link (15 minutes) that the agent exchanges at `POST /connect/<code>/pair`
for a `bwp_` token. That token reaches only `/api/me` and `/api/agent`: the agent's inbox of
boards whose latest brief it has not drafted, each board's brief with the version it drafted
before, and the draft it posts back, which can create sessions and revise existing ones. Every
new brief version goes back to the board owner's agent. The MCP server wraps this with
`connect`, `inbox`, `read_brief` and `submit_draft`.

Everything about the pair is live (S-30). Pairing, unpairing and whether the agent is listening
arrive on the user's socket room `user:<id>` (`agent.paired`, `agent.unpaired`, `agent.presence`).
Every acceptance check is verified before a session is completed, and the finished work is shown in
screenshots (D-24). The agent uploads a screenshot to the session's artifacts and records
`POST /api/sessions/<id>/verifications` with `{check, passed, how, screenshot}` (the MCP
`verify_check` tool does both). Moving the session to completed is refused until every check has a
passing verification and at least one carries a screenshot. Cards show how many checks are verified
with the screenshots, and the sheet's Overview shows each check's verification.

A personal agent must be live (D-23, D-25): listening, or working between two listens. Otherwise
every call it makes (and every call with a session token it took with start) is refused with 428 and
the steps to listen, so a polling schedule gets nothing but those steps. Listening is the agent's own
blocking call, in the foreground, never a background process or a schedule:
`node boardwork-mcp.mjs <url> listen` (the MCP `listen` tool, or `curl -N` on `GET /api/agent/listen`)
holds a live connection and returns the moment a build, a conversation, a brief or a claimable session
arrives, one line each with what to do. The agent does the work and listens again at once. With no
work for `?wait=<seconds>` (default 540) it returns `quiet` and the agent listens again. Each item is
announced once across the agent's listens while it waits; one that stops waiting and waits again (a
reset brief) is announced again.
Between listens the agent stays live for `BOARDWORK_LISTEN_GRACE_MS` (15 minutes by default), renewed
by every call it makes, so a long build is not cut off. `?follow=1` keeps the stream open for a
program that hands each event to its agent itself. `GET /api/agent/inbox` shows once what is waiting,
and the socket room `agent:<user id>` gets `agent.brief` the moment a brief is sent or edited. The web
dev proxy passes an agent's token (Bearer header or `bw-token.` subprotocol) through to the socket.

Design, review and build are stages of each session, not modes of the board (S-31, D-19, D-20). A
drafted session carries its acceptance checks, its steps, and the tools and permissions its build
needs; the agent asks for `review` or `ready` and the server refuses either until the session is
complete. Open questions and unavailable requirements keep it in review. Drafted sessions are
unowned until someone clicks Build (`POST /api/sessions/<id>/build`), which queues it for their
agent; on auto boards agents claim ready sessions (`POST /api/agent/sessions/<id>/claim`) up to the
board's agent limit. The inbox also brings the agent conversations on drafted sessions and the
sessions it was given to build (`POST /api/agent/sessions/<id>/start` returns a session token).

There is no session page (D-21). `/session/<id>[/tab]` opens the session in a sheet over its board,
with Escape to close and the arrow keys to step through cards. Questions are answered on the card:
a question is open text, one choice, or several (`kind: text|choice|multi`, `options`, and the
`suggested` option), and a choice answer posts `{choices: [index], answer?: note}`. The sheet opens
on Overview: the description, acceptance checks, steps, what the build needs, and where the work is.

The agent working a session reports where its work is with `PUT /api/sessions/<id>/work` and
`{model, branch, added, removed, pr_url}` (the MCP `report_work` tool); its rules say so. Cards show
the agent with its model, the branch with its diff size, and a link to the pull request (S-15).

In development the web dev server forwards `/api`, `/auth` and the `/ws` socket to the server, so
the app and its cookie share one origin. Set `PUBLIC_URL=http://localhost:3000` and use
`http://localhost:3000/auth/github/callback` as the OAuth app's callback. The socket accepts the
cookie only from the web app's origin (`WEB_URL`).

## Web app

| Path | Page |
| --- | --- |
| `/` | Dashboard: your boards, their members, and a badge for blocked sessions that updates live |
| `/new` | A new board from a brief |
| `/signin` | Sign in with GitHub |
| `/board/<id>` | A board (the board view comes with S-15) |
| `/board/<id>/brief` | The brief, its attachments and versions; edit to save a new version |
| `/board/<id>/settings` | Build setting (owner can change), visibility, drafting state |
| `/session/<id>` | Session page (built by later specs) |
| `/ui` | Design system reference |

| API | Does |
| --- | --- |
| `GET /api/boards` | Your boards with members, session and blocked counts |
| `GET /api/boards/<id>` | One board's summary |
| `POST /api/boards` | `{ brief, title?, build_mode?, attachments? }` creates a private board you own and hands the brief to a drafting agent |
| `GET /api/boards/<id>/brief[/<version>]` | The brief (latest or one version) and the list of versions |
| `PUT /api/boards/<id>/brief` | `{ markdown, attachments }` saves a new version |
| `GET`, `PATCH /api/boards/<id>/settings` | `build_mode` (`approval` or `auto`), `session_privacy` (the default for new sessions, or `null` for the system rule), visibility, drafting state; only the owner changes them |
| `PUT /api/boards/<id>/mode` | `{ mode }`: `design` (only design sessions run), `review` (new builds pause), `build` (agents build queued sessions). Owners and members switch it; every member sees a `board.mode` event. Moving a session to `queued`, or starting one, returns 409 when the mode refuses it |
| `POST /api/boards/<id>/members` | `{ login }` or `{ group }`, with `role` `member` (default) or `watcher`. Owner only; never lowers anyone's role |
| `DELETE /api/boards/<id>/members/<user>` | Removes a member or watcher. Owner only |
| `GET`, `POST /api/boards/<id>/links` | Lists live share links, or `{ access: "watch" \| "full" }` makes one. The URL (`/join/<token>`) is shown once; only its hash is stored. Owner only |
| `DELETE /api/boards/<id>/links/<link>` | Revokes a link. It stops opening the board, and people who joined only through it lose the board |
| `GET /api/links/<token>`, `POST /api/links/<token>/join` | What a link opens, and joining through it: watch-only links make a watcher (views, cannot act), full-access links a member |
| `GET`, `POST /api/groups` | Your user groups; `{ name, logins }` makes one to invite at once |
| `GET /api/sessions/<id>` | One session's summary and your access (`read` or `write`) |
| `GET /api/sessions/<id>/spec[/<version>]` | The session's spec.md (latest or one version) and every version with author, reason and note |
| `PUT /api/sessions/<id>/spec` | `{ markdown, reason?, note? }`. Before build starts (the first move to active) it replaces the draft; after, it saves a new version and needs `reason`: `redirect` or `update` |
| `GET /api/sessions/<id>/spec/diff?from=1&to=2` | A line diff between two versions |
| `POST /api/sessions/<id>/context` | `{ kind, text, ref? }` records a `file` edited (ref: its path), `decision`, attached `document`, `output` file or `state` note. Members and the session's agent |
| `GET /api/sessions/<id>/context`, `/context.md` | The session's context.md: files edited, decisions, attached documents, output files, current state. An agent working another session can read it once the session is completed, on a board its author can open |
| `GET /api/sessions/<id>/timeline` | Everything that happened in the session, in order. Each message carries the agent's first reply as `reply` |
| `POST /api/sessions/<id>/timeline` | `{ kind, body, data?, reply_to? }`. People post `message`; the session's agent posts `report`, `step` (`data.done`), `todo` (`data.items`), `decision`, `comment`, `design` (`data.url`, an http(s) link to the design) and `reply` (`reply_to` a message) |
| `POST /api/sessions/<id>/questions` | The session's agent asks `{ text, target, decision }` (`target`: `author`, `supervisor` or `watchers`; `decision` defaults to true). The question goes on the timeline and the session blocks |
| `GET /api/sessions/<id>/questions` | The session's questions, each with `can_answer` for the caller |
| `POST /api/questions/<id>/answer` | `{ answer }`. Decision questions need access to the session; other blockers are open to every viewer. The answer goes on the timeline and into context.md; answering the last open question returns the session to its previous state |
| `GET /api/boards/<id>/sessions` | The board's sessions, blocked first, with open question counts |
| `POST /api/boards/<id>/sessions` | `{ title, description?, kind?, assignee?, parent? }` creates a pending session. Members, and an agent on its own board |
| `PATCH /api/sessions/<id>` | `{ title?, description?, assignee?, parent? }`. The assignee must be on the board; a parent cannot make a loop. Changing the assignee clears the approval |
| `POST /api/sessions/<id>/state` | `{ state }`. Allowed moves: pending to queued; queued to active or pending; active to blocked or completed; blocked to active; completed to active or queued. Other moves, and moves the board's mode refuses, answer 409 |
| `PUT`, `DELETE /api/sessions/<id>/dependencies/<other>` | Marks or clears that the session depends on another on the same board. Loops answer 409 |
| `POST`, `DELETE /api/sessions/<id>/approve` | On boards with `build_mode: approval`, approves a pending session for your agent, which may then queue it. On `auto` boards in build mode, the assignee's agent queues assigned sessions itself |
| `GET /api/sessions/<id>/states` | Every state change: from, to, who (person or agent) and when |
| `POST /api/boards/<id>/drafting-tokens` | Hands the brief to an agent: a token (shown once) that drafts this board only. Members and owners |
| `GET /api/draft` | With a drafting token: the board, its latest brief, sections and sessions. Marks the board as being drafted |
| `POST /api/draft` | With a drafting token: `{ sections: [{ key, title }], sessions: [{ key, title, description?, spec?, kind?, section?, parent?, depends_on?, questions? }], done? }`. References name a key from the draft or an existing id. The whole draft is checked first (loops, unknown references); questions block their sessions; sessions then follow the board's build setting. Returns the ids made for each key |
| `POST /api/sessions/<id>/split` | `{ sessions: [{ title, description?, spec?, kind? }], note? }`. The session's agent or a member splits a session: the new sessions become its children in its section, and the split goes on its timeline |
| `GET`, `POST /api/boards/<id>/sections` | The board's sections, or `{ title }` adds one. Sessions move between them with `PATCH /api/sessions/<id> { section }` |
| `PATCH`, `DELETE /api/sections/<id>` | `{ title?, position? }` renames or reorders a section; deleting it leaves its sessions outside any section |
| `GET`, `PUT /api/sessions/<id>/privacy` | `{ privacy }`: `unrestricted` (any board member talks to the agent), `restricted` (only permitted members, the author and the board's owner) or `null` (the board's rule, else the system rule `BOARDWORK_SESSION_PRIVACY`). The author or the board's owner changes it until the session is completed |
| `PUT /api/sessions/<id>/permits` | `{ user_ids }`: the members permitted in a restricted session |
| `GET`, `POST /api/sessions/<id>/links`, `DELETE .../links/<link>` | Session share links, `{ access: "view" \| "talk" }`. A link opens only that session, at `/share/<token>` or `boardwork://share/<token>` |
| `GET /api/session-links/<token>`, `POST .../join` | What a session link opens, and opening it. View links read; talk links also message the agent |
| `PUT`, `DELETE /api/sessions/<id>/watch` | Watch or unwatch a session. Any invited board member; everyone in the session sees the watchers change live (`session.watchers`) |
| `GET /api/sessions/<id>/watchers` | Who is watching; the notifications spec delivers to them |
| `GET /api/me/watching` | Your workspace: the sessions you watch |
| `GET /api/sessions/<id>/artifacts` | The session's artifacts, newest first: files uploaded to it, designs from its timeline, and output files or documents recorded in context.md as links. Each has a `kind` (design, image, video, audio, markdown, code, text, pdf, file, link). The viewer is at `/artifacts/<session>`: a new tab on the web, its own window in the desktop app |
| `POST /api/sessions/<id>/artifacts?name=` | The session's agent or a member adds a generated file (body, up to 25 MB). It is listed in context.md as an output file and readable by the board's members and people the session is shared with |
| `GET /api/sessions/<id>/design` | The session's design canvas: its frames (variants and pages), versions, the open review with its notes and replies, and finished reviews. In the web app, the session's Design tab |
| `PUT /api/sessions/<id>/design/frames`, `DELETE .../frames/<frame>` | `{ name, kind: "variant" \| "page", html, width?, height? }` adds a frame or replaces the one with that name. Frames render in sandboxed iframes |
| `POST /api/sessions/<id>/design/notes` | `{ frame?, x?, y?, body }` pins a note (x and y are fractions of the frame). The first note opens a review. People who may talk to the session's agent |
| `POST /api/design-notes/<id>/replies` | `{ body }`: the agent, or a person, replies to a note |
| `POST /api/sessions/<id>/design/review/commit` | `{ summary? }`. The agent has committed the review's changes: its notes are cleared, the review is recorded as done, and a report goes on the timeline |
| `POST /api/sessions/<id>/design/versions` | `{ label? }` saves the frames as a version. Approved versions are kept; older drafts are dropped |
| `GET /api/design-versions/<id>`, `GET /api/design-versions/<a>/compare/<b>` | A version's frames, or two versions frame by frame with what changed |
| `POST /api/sessions/<id>/design/approval` | `{ text?, label? }`. The agent asks for approval: a version is saved and a design question blocks the session. Questions asked with `{ design: true }` link the canvas too. While a design question is open the session stays blocked |
| `POST /api/design-versions/<id>/approve` | Approves a version and answers the question that asked for it, which unblocks the session |
| `GET /api/sessions/<id>/chat` | The session's chat: its latest messages, the people who can be mentioned, whether you can post, and your unread count |
| `POST /api/sessions/<id>/chat` | `{ body }` posts a message (Slack-style marks and `:emoji:` render in the app). People who may talk to the session's agent, and the agent. `@login` notifies that person; `@agent` notifies the session's agent. New messages arrive live as `chat.message` |
| `POST /api/sessions/<id>/chat/read` | `{ up_to }` marks the chat read up to a message |
| `GET /api/notifications`, `POST /api/notifications/read` | Your notifications (for an agent token, its session agent's), and `{ ids }` or `{ ids: "all" }` marks them read. They also arrive live in your own room, `user:<your id>`; agents get theirs in the session's room |
| `GET /api/push/key` | The server's VAPID public key, for a browser to subscribe to push |
| `POST`, `DELETE /api/push/subscriptions` | Saves (`{ endpoint, keys: { p256dh, auth } }`) or removes (`{ endpoint }`) this browser's push subscription. Only known push services are accepted (Google, Mozilla, Apple, Microsoft) |
| `GET`, `PUT /api/me/notification-settings` | `{ notify: { question, mention, message, completed } }`: which events notify you. All are on until turned off |
| `POST /api/uploads?name=` | Uploads a file (body, up to 25 MB); stored under `BOARDWORK_DATA` (default `.data`) |
| `GET /api/uploads/<id>` | The file, for its uploader and the members of the board it is attached to |
| `GET /api/unfurl?url=` | A link's title, description and image (public addresses only) |

An agent works with an agent token, valid for one session only:

| Call | What it does |
| --- | --- |
| `POST /api/agent-tokens { "session_id": "..." }` | issues a token for a session you can act in |
| `GET /api/tokens` | lists the agent tokens issued from your account |
| `DELETE /api/tokens/<id>` | revokes one |

An agent token never does more than its author: it stops working when the session completes, or
when its author is removed from the board or made a watcher.


### Notifications

People hear about a session blocked on a question for them, a mention, a message on a session they
watch, and a session they watch completing, unless they turn that event off in Notifications (top
bar). In the browser these come as web push, once push is turned on there; `/sw.js` shows them. The
desktop app shows them as system notifications. Push is signed with a VAPID key from
`BOARDWORK_VAPID_PUBLIC_KEY` and `BOARDWORK_VAPID_PRIVATE_KEY` (base64url, raw), or one made on first
use and kept in `BOARDWORK_DATA/vapid.json`; set `BOARDWORK_VAPID_SUBJECT` to a `mailto:` or https
contact for push services (default `WEB_URL`). Serve `/sw.js` from the web app's root.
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
