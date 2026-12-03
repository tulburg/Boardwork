// S-27: session chat, mentions and unread counts.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { sql } from "../src/db";
import { issueAgentToken } from "../src/tokens";
import { api, board, connect, member, session, tlsServer, user } from "../../test/helpers";

let srv: Awaited<ReturnType<typeof tlsServer>>, base: string, wsUrl: string;
beforeAll(async () => {
  srv = await tlsServer();
  base = `https://localhost:${srv.port}`;
  wsUrl = `wss://localhost:${srv.port}/ws`;
});
afterAll(() => { srv.stop(true); });

async function setup() {
  const me = await user(), ada = await user();
  const b = await board(me.id);
  await member(b, ada.id);
  const s = await session(b, me.id);
  const agent = (await issueAgentToken(me.id, s)).token;
  const [{ login }] = await sql`select login from users where id = ${ada.id}`;
  return { me, ada, adaLogin: login as string, b, s, agent };
}
const say = (s: string, token: string, text: string) => api(base, `/api/sessions/${s}/chat`, { method: "POST", token, body: { body: text } });

test("people and the session's agent chat; messages arrive live", async () => {
  const { me, ada, s, agent } = await setup();
  const c = await connect(wsUrl, ada.token);
  c.send({ op: "join", room: `session:${s}` });
  await c.next((x) => x.op === "joined");
  expect((await say(s, me.token, "Morning *all* :wave:")).status).toBe(201);
  expect((await c.next((x) => x.op === "event" && x.type === "chat.message")).data.message.body).toBe("Morning *all* :wave:");
  expect((await say(s, agent, "Starting on the cart.")).data.message.who.agent).toBe(true);
  c.close();
  const r = await api(base, `/api/sessions/${s}/chat`, { token: ada.token });
  expect(r.data.messages.map((m: any) => m.body)).toEqual(["Morning *all* :wave:", "Starting on the cart."]);
  expect(r.data.can_post).toBe(true);
});

test("a mention notifies the mentioned user, live in their own room", async () => {
  const { me, ada, adaLogin, s } = await setup();
  const c = await connect(wsUrl, ada.token);
  c.send({ op: "join", room: `user:${ada.id}` });
  await c.next((x) => x.op === "joined");
  const m = await say(s, me.token, `@${adaLogin} can you check the totals?`);
  expect(m.data.message.mentions).toEqual([{ kind: "user", id: ada.id, login: adaLogin }]);
  const n = await c.next((x) => x.op === "event" && x.type === "notification");
  expect(n.data).toMatchObject({ kind: "mention", user_id: ada.id, url: `/session/${s}` });
  expect(n.data.title).toContain("mentioned you");
  c.close();
  const list = await api(base, "/api/notifications", { token: ada.token });
  expect(list.data.notifications[0].body).toContain("can you check the totals?");
  await api(base, "/api/notifications/read", { method: "POST", token: ada.token, body: { ids: "all" } });
  expect((await api(base, "/api/notifications", { token: ada.token })).data.notifications[0].read_at).not.toBeNull();
  // Nobody else's room.
  const spy = await connect(wsUrl, me.token);
  spy.send({ op: "join", room: `user:${ada.id}` });
  expect((await spy.next((x) => x.op === "error" || x.op === "joined")).op).toBe("error");
  spy.close();
});

test("a mention of @agent notifies the session's agent", async () => {
  const { ada, s, agent } = await setup();
  await say(s, ada.token, "@agent please use the new palette");
  const n = await api(base, "/api/notifications", { token: agent });
  expect(n.data.notifications).toHaveLength(1);
  expect(n.data.notifications[0]).toMatchObject({ kind: "mention", for_agent: true, session_id: s });
  // The user's own list does not carry the agent's.
  const [{ author_id }] = await sql`select author_id from sessions where id = ${s}`;
  expect((await sql`select count(*)::int as n from notifications where user_id = ${author_id} and not for_agent`)[0].n).toBe(0);
});

test("unread counts follow each reader's mark", async () => {
  const { me, ada, s } = await setup();
  await say(s, me.token, "one");
  const two = await say(s, me.token, "two");
  expect((await api(base, `/api/sessions/${s}/chat`, { token: ada.token })).data.unread).toBe(2);
  expect((await api(base, `/api/sessions/${s}/chat`, { token: me.token })).data.unread).toBe(0);
  const r = await api(base, `/api/sessions/${s}/chat/read`, { method: "POST", token: ada.token, body: { up_to: two.data.message.id } });
  expect(r.data.unread).toBe(0);
});

test("chat follows the session's privacy; watchers read but do not post", async () => {
  const { me, ada, b, s } = await setup();
  const eve = await user();
  await member(b, eve.id, "watcher");
  expect((await say(s, eve.token, "hi")).status).toBe(403);
  expect((await api(base, `/api/sessions/${s}/chat`, { token: eve.token })).data.can_post).toBe(false);
  await sql`update sessions set privacy = 'restricted' where id = ${s}`;
  expect((await say(s, ada.token, "hi")).status).toBe(403);
  expect((await say(s, me.token, "hi")).status).toBe(201);
});
