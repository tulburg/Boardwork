// Calls to the Boardwork server. In development web/dev.ts proxies /api and /auth to it, so the
// browser's sign-in cookie goes along on the same origin.
import type { Attachment, LinkPreview } from "@boardwork/ui";

export type PersonalAgent = { name: string; connected_at: string; last_seen_at: string | null; listening?: boolean };
// agent: the user's personal agent (S-29), or null until they pair one.
export type Me = { id: string; login: string; name: string | null; avatar_url: string | null; agent?: PersonalAgent | null };
export type Member = { id: string; login: string; name: string | null; avatar_url: string | null; role: string; status?: "active" | "suspended" };
export type BuildMode = "approval" | "auto";
export type BoardMode = "design" | "review" | "build";
export type BoardSummary = { id: string; title: string; role: "owner" | "member" | "watcher"; mode: BoardMode; build_mode: BuildMode; visibility: "private"; draft_state: string; blocked: number; sessions: number; updated_at: string; members: Member[]; org_id?: string | null; org_name?: string | null };

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const r = await fetch(path, { credentials: "same-origin", ...init, headers: { "content-type": "application/json", ...init.headers } });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new ApiError(r.status, (data as { error?: string }).error ?? `request failed (${r.status})`);
  return data as T;
}

export const getMe = () => call<{ user: Me; agent: PersonalAgent | null }>("/api/me").then((d) => ({ ...d.user, agent: d.agent }));
export const getAgent = () => call<{ agent: PersonalAgent | null }>("/api/agent").then((d) => d.agent);
export const startPairing = () => call<{ url: string; expires_at: string }>("/api/agent/pairings", { method: "POST", body: "{}" });
export const unpairAgent = () => call<{ agent: null }>("/api/agent", { method: "DELETE" });
export const getBoards = () => call<{ boards: BoardSummary[] }>("/api/boards").then((d) => d.boards);
export const getBoard = (id: string) => call<{ board: BoardSummary }>(`/api/boards/${id}`).then((d) => d.board);
export const createBoard = (brief: string, o: { title?: string; build_mode?: BuildMode; attachments?: BriefAttachment[]; org_id?: string | null; area?: string | null } = {}) =>
  call<{ board: BoardSummary }>("/api/boards", { method: "POST", body: JSON.stringify({ brief, ...o }) }).then((d) => d.board);

// The brief (S-8): its attachments as the server stores them.
export type BriefAttachment =
  | { kind: "file" | "image"; upload: string; name: string; type: string; size: number }
  | { kind: "link"; url: string; title?: string; description?: string; image?: string; site?: string }
  | { kind: "board"; board: string; title: string };
export type Brief = { version: number; markdown: string; attachments: BriefAttachment[]; author_id: string; created_at: string };
export type BriefVersion = { version: number; author: string; created_at: string };
export type Privacy = "unrestricted" | "restricted";
export type Settings = { build_mode: BuildMode; visibility: "private"; draft_state: string; session_privacy?: Privacy | null; system_session_privacy?: Privacy; agent_limit?: number };

export const getBrief = (id: string, version?: number) =>
  call<{ brief: Brief; versions: BriefVersion[] }>(`/api/boards/${id}/brief${version ? `/${version}` : ""}`);
export const saveBrief = (id: string, markdown: string, attachments: BriefAttachment[]) =>
  call<{ brief: Brief; versions: BriefVersion[] }>(`/api/boards/${id}/brief`, { method: "PUT", body: JSON.stringify({ markdown, attachments }) });
export const getSettings = (id: string) => call<{ settings: Settings }>(`/api/boards/${id}/settings`).then((d) => d.settings);
export const setBoardMode = (id: string, mode: BoardMode) =>
  call<{ id: string; mode: BoardMode }>(`/api/boards/${id}/mode`, { method: "PUT", body: JSON.stringify({ mode }) }).then((d) => d.mode);
export type ShareLink = { id: string; access: "watch" | "full"; created_at: string; created_by: string; joined: number; url?: string };
export type Group = { id: string; name: string; members: string[]; org_id?: string | null; org_name?: string | null };
export type LinkPreview_ = { board: { id: string; title: string }; access: "watch" | "full"; role: Member["role"] | null };
export const invite = (id: string, who: { login?: string; group?: string }, role: "member" | "watcher") =>
  call<{ added: number }>(`/api/boards/${id}/members`, { method: "POST", body: JSON.stringify({ ...who, role }) });
export const removeMember = (id: string, userId: string) => call(`/api/boards/${id}/members/${userId}`, { method: "DELETE" });
export const getLinks = (id: string) => call<{ links: ShareLink[] }>(`/api/boards/${id}/links`).then((d) => d.links);
export const createLink = (id: string, access: "watch" | "full") =>
  call<{ link: ShareLink & { url: string } }>(`/api/boards/${id}/links`, { method: "POST", body: JSON.stringify({ access }) }).then((d) => d.link);
export const revokeLink = (id: string, linkId: string) => call<{ removed: number }>(`/api/boards/${id}/links/${linkId}`, { method: "DELETE" });
export const getGroups = () => call<{ groups: Group[] }>("/api/groups").then((d) => d.groups);
export const previewLink = (token: string) => call<LinkPreview_>(`/api/links/${token}`);
export const joinLink = (token: string) => call<{ board: { id: string; title: string }; role: Member["role"] }>(`/api/links/${token}/join`, { method: "POST" });
export const saveSettings = (id: string, s: { build_mode?: BuildMode; session_privacy?: Privacy | null; agent_limit?: number }) =>
  call<{ settings: Settings }>(`/api/boards/${id}/settings`, { method: "PATCH", body: JSON.stringify(s) }).then((d) => d.settings);

export async function uploadFile(file: Blob, name: string): Promise<{ id: string; url: string; name: string; type: string; size: number }> {
  const r = await fetch(`/api/uploads?name=${encodeURIComponent(name)}`, { method: "POST", credentials: "same-origin", headers: { "content-type": file.type || "application/octet-stream" }, body: file });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new ApiError(r.status, data.error ?? "upload failed");
  return data.upload;
}

// Composer attachments to the brief's: files are uploaded first, board links become board refs.
export async function toBriefAttachments(list: Attachment[]): Promise<BriefAttachment[]> {
  return Promise.all(list.map(async (a): Promise<BriefAttachment> => {
    if (a.kind === "link") {
      if (a.board) return { kind: "board", board: a.board, title: a.title ?? a.name };
      return { kind: "link", url: a.url, title: a.title, description: a.description, image: a.image, site: a.site };
    }
    const id = a.upload ?? (a.file ? (await uploadFile(a.file, a.name)).id : null);
    if (!id) throw new Error(`${a.name} could not be uploaded`);
    return { kind: a.kind, upload: id, name: a.name, type: a.type, size: a.size };
  }));
}

// The brief's attachments back to the composer's.
export function fromBriefAttachments(list: BriefAttachment[]): Attachment[] {
  return list.map((a, i): Attachment => {
    const id = `saved-${i}`;
    if (a.kind === "board") return { id, kind: "link", url: `${location.origin}/board/${a.board}`, name: a.title, title: a.title, board: a.board };
    if (a.kind === "link") return { ...a, id, name: a.site ?? new URL(a.url).hostname };
    return { id, kind: a.kind, name: a.name, type: a.type, size: a.size, upload: a.upload, url: `/api/uploads/${a.upload}` };
  });
}

// A link to a board on this app shows as that board; any other link gets a preview from the server.
export async function unfurlLink(url: string): Promise<LinkPreview | null> {
  const u = new URL(url);
  const m = /^\/board\/([\w-]+)\/?$/.exec(u.pathname);
  if (m && u.origin === location.origin) {
    const b = await getBoard(m[1]!).catch(() => null);
    return b ? { title: b.title, board: b.id, site: "Board" } : null;
  }
  const r = await fetch(`/api/unfurl?url=${encodeURIComponent(url)}`, { credentials: "same-origin" }).catch(() => null);
  return r?.ok ? ((await r.json()) as LinkPreview) : null;
}

// S-21: an agent working a session, acting for its author. online while it has the session open.
export type RunningAgent = { id: string; name: string; model?: string | null; author: string; author_name: string | null; online: boolean };

// Sessions (S-13): one session's summary and its spec.md with versions and diffs.
export type SessionSummary = {
  id: string; title: string; description: string; state: "pending" | "queued" | "active" | "blocked" | "completed"; kind: "design" | "code";
  started_at: string | null; created_at: string; board_id: string; board_title: string; author: string; author_name: string | null; author_avatar: string | null; access: "read" | "write";
  privacy?: Privacy; privacy_from?: "session" | "board" | "system"; can_message?: boolean; can_manage?: boolean;
  watchers?: Watcher[]; watching?: boolean; can_watch?: boolean;
  agents?: RunningAgent[];
  section_id?: string | null; section_title?: string | null;
  stage?: Stage; acceptance?: string[]; requirements?: Requirement[]; open_questions?: number;
  assignee_id?: string | null; assignee?: string | null; assignee_name?: string | null; assignee_avatar?: string | null; approved_by?: string | null;
  build_mode?: BuildMode; board_mode?: BoardMode; moves?: SessionSummary["state"][];
  parent?: SessionLinkRef | null; children?: SessionLinkRef[]; depends_on?: SessionLinkRef[]; needed_by?: SessionLinkRef[];
};
export type SpecReason = "draft" | "redirect" | "update";
export type Spec = { version: number; markdown: string; reason: SpecReason; note: string; by_agent: boolean; created_at: string; author: string };
export type SpecVersion = Omit<Spec, "markdown">;
export type DiffLine = { op: " " | "-" | "+"; text: string; a?: number; b?: number };
export type SpecDiff = { from: number; to: number; added: number; removed: number; lines: DiffLine[] };
export const getSession = (id: string) => call<{ session: SessionSummary }>(`/api/sessions/${id}`).then((d) => d.session);
export const getSpec = (id: string, version?: number) => call<{ spec: Spec; versions: SpecVersion[] }>(`/api/sessions/${id}/spec${version ? `/${version}` : ""}`);
export const saveSpec = (id: string, markdown: string, o: { reason?: "redirect" | "update"; note?: string } = {}) =>
  call<{ version: number; created: boolean; spec: Spec; versions: SpecVersion[] }>(`/api/sessions/${id}/spec`, { method: "PUT", body: JSON.stringify({ markdown, ...o }) });
export const compareSpec = (id: string, from: number, to: number) => call<SpecDiff>(`/api/sessions/${id}/spec/diff?from=${from}&to=${to}`);

// A session's context.md (S-14).
export type ContextEntry = { id: string; kind: "file" | "decision" | "document" | "output" | "state"; text: string; ref: string; actor: string; created_at: string };
export const getContext = (id: string) => call<{ markdown: string; entries: ContextEntry[] }>(`/api/sessions/${id}/context`);

// A session's timeline (S-16).
export type TimelineEntry = {
  id: string; kind: "report" | "step" | "todo" | "decision" | "question" | "comment" | "message" | "reply" | "design" | "split";
  body: string; data: any; created_at: string; reply_to?: string | null; reply?: TimelineEntry | null;
  who: { id: string; login: string; name: string | null; avatar_url: string | null; agent: boolean };
};
export const getTimeline = (id: string) => call<{ entries: TimelineEntry[] }>(`/api/sessions/${id}/timeline`).then((d) => d.entries);
export const postMessage = (id: string, body: string) =>
  call<{ entry: TimelineEntry }>(`/api/sessions/${id}/timeline`, { method: "POST", body: JSON.stringify({ kind: "message", body }) }).then((d) => d.entry);

// Questions that block a session (S-17), and a board's sessions.
export const answerQuestion = (questionId: string, answer: string, choices?: number[]) =>
  call<{ state: string; open: number }>(`/api/questions/${questionId}/answer`, { method: "POST", body: JSON.stringify(choices ? { answer, choices } : { answer }) });
// D-21: an open question as a board card shows it, answered on the card.
export type QuestionKind = "text" | "choice" | "multi";
export type OpenQuestion = { id: string; text: string; target: "author" | "supervisor" | "watchers"; decision: boolean; kind: QuestionKind; options: string[]; suggested: number | null };
export type Stage = "drafting" | "review" | "ready";
// D-24: an acceptance check's latest verification, with a screenshot of the finished work.
export type Verification = { id: string; check: number; check_text: string; passed: boolean; how: string; screenshot: { id: string; name: string; url: string } | null; by_agent: boolean; author: string; at: string };
export type Requirement = { kind: "tool" | "permission"; name: string; available: boolean; note?: string };
export type BoardSession = {
  id: string; title: string; state: SessionSummary["state"]; kind: "design" | "code"; author: string; open_questions: number; section_id?: string | null; parent_id?: string | null; depends_on?: string[];
  // S-15: what a board card shows.
  description?: string; created_at?: string; started_at?: string | null; approved_at?: string | null; author_id?: string; author_name?: string | null; author_avatar?: string | null;
  // S-31: the stage of a pending session, what it carries, and who owns it once built.
  stage?: Stage; acceptance?: string[]; requirements?: Requirement[]; owner_id?: string | null; owner?: string | null; owner_name?: string | null; owner_avatar?: string | null;
  question?: { text: string; target: "author" | "supervisor" | "watchers" } | null; questions?: OpenQuestion[];
  // S-15: where the work is, as the agent reports it.
  owner_agent?: { name: string; listening: boolean } | null;
  verifications?: Verification[];
  branch?: string | null; diff_added?: number | null; diff_removed?: number | null; pr_url?: string | null; pr_number?: number | null;
  steps?: { text: string; done: boolean }[]; watchers?: Watcher[]; agents?: RunningAgent[]; last_activity?: string | null;
};
export const getBoardSessions = (id: string) => call<{ sessions: BoardSession[] }>(`/api/boards/${id}/sessions`).then((d) => d.sessions);

// Session privacy and share links (S-18).
export type SessionLink = { id: string; access: "view" | "talk"; created_at: string; created_by: string; joined: number; url?: string };
export type PrivacyState = { privacy: Privacy; from: "session" | "board" | "system"; permits: Omit<Member, "role">[]; can_message: boolean; can_manage: boolean };
export const getPrivacy = (id: string) => call<PrivacyState>(`/api/sessions/${id}/privacy`);
export const setSessionPrivacy = (id: string, privacy: Privacy | null) => call(`/api/sessions/${id}/privacy`, { method: "PUT", body: JSON.stringify({ privacy }) });
export const setPermits = (id: string, user_ids: string[]) => call(`/api/sessions/${id}/permits`, { method: "PUT", body: JSON.stringify({ user_ids }) });
export const getSessionLinks = (id: string) => call<{ links: SessionLink[] }>(`/api/sessions/${id}/links`).then((d) => d.links);
export const createSessionLink = (id: string, access: "view" | "talk") =>
  call<{ link: SessionLink & { url: string } }>(`/api/sessions/${id}/links`, { method: "POST", body: JSON.stringify({ access }) }).then((d) => d.link);
export const revokeSessionLink = (id: string, linkId: string) => call(`/api/sessions/${id}/links/${linkId}`, { method: "DELETE" });
export type SessionLinkPreview = { session: { id: string; title: string; board_title: string }; access: "view" | "talk" };
export const previewSessionLink = (token: string) => call<SessionLinkPreview>(`/api/session-links/${token}`);
export const joinSessionLink = (token: string) => call<{ session: { id: string } }>(`/api/session-links/${token}/join`, { method: "POST" });

// Watching sessions (S-19).
export type Watcher = { id: string; login: string; name: string | null; avatar_url: string | null };
export type Watched = { id: string; title: string; state: SessionSummary["state"]; board_id: string; board_title: string; watched_at: string };
export const watchSession = (id: string, on: boolean) => call<{ watching: boolean; watchers: Watcher[] }>(`/api/sessions/${id}/watch`, { method: on ? "PUT" : "DELETE" });
export const getWorkspace = () => call<{ sessions: Watched[] }>("/api/me/watching").then((d) => d.sessions);

// The session lifecycle (S-12).
export type SessionLinkRef = { id: string; title: string; state: SessionSummary["state"] };
export type StateChange = { from_state: string; to_state: string; actor: string; at: string; login: string | null };
export const moveSession = (id: string, state: SessionSummary["state"]) => call(`/api/sessions/${id}/state`, { method: "POST", body: JSON.stringify({ state }) });
export const createBoardSession = (boardId: string, f: { title: string; description?: string; kind?: "design" | "code" }) =>
  call<{ session: { id: string } }>(`/api/boards/${boardId}/sessions`, { method: "POST", body: JSON.stringify(f) }).then((d) => d.session);
export const updateSession = (id: string, f: { title?: string; description?: string; assignee?: string | null; parent?: string | null; section?: string | null }) =>
  call<{ session: SessionSummary }>(`/api/sessions/${id}`, { method: "PATCH", body: JSON.stringify(f) }).then((d) => d.session);
export const setDependency = (id: string, other: string, on: boolean) => call(`/api/sessions/${id}/dependencies/${other}`, { method: on ? "PUT" : "DELETE" });
// S-31: Build makes the clicking user a drafted session's owner and queues it for their agent.
export const buildSession = (id: string) => call<{ session: SessionSummary }>(`/api/sessions/${id}/build`, { method: "POST" }).then((d) => d.session);
export const approveSession = (id: string, on: boolean) => call<{ session: SessionSummary }>(`/api/sessions/${id}/approve`, { method: on ? "POST" : "DELETE" }).then((d) => d.session);
export const getStates = (id: string) => call<{ states: StateChange[] }>(`/api/sessions/${id}/states`).then((d) => d.states);

// Drafting, sections and splits (S-22).
export type Section = { id: string; title: string; position: number };
export const getBoardOutline = (id: string) => call<{ sessions: BoardSession[]; sections: Section[] }>(`/api/boards/${id}/sessions`);
export const addSection = (boardId: string, title: string) =>
  call<{ sections: Section[] }>(`/api/boards/${boardId}/sections`, { method: "POST", body: JSON.stringify({ title }) }).then((d) => d.sections);
export const renameSection = (id: string, title: string) =>
  call<{ sections: Section[] }>(`/api/sections/${id}`, { method: "PATCH", body: JSON.stringify({ title }) }).then((d) => d.sections);
export const issueDraftingToken = (boardId: string) => call<{ id: string; token: string }>(`/api/boards/${boardId}/drafting-tokens`, { method: "POST", body: "{}" });

// A session's artifacts (S-25).
export type ArtifactKind = "design" | "image" | "video" | "audio" | "markdown" | "code" | "text" | "pdf" | "file" | "link";
export type Artifact = { id: string; kind: ArtifactKind; title: string; type: string; size: number | null; url: string; at: string; by_agent: boolean };
export const getArtifacts = (id: string) => call<{ artifacts: Artifact[] }>(`/api/sessions/${id}/artifacts`).then((d) => d.artifacts);

// The design canvas (S-26).
export type DesignFrame = { id: string; name: string; kind: "variant" | "page"; html: string; width: number; height: number; position: number; updated_at: string };
export type DesignNote = { id: string; frame_id: string | null; x: number | null; y: number | null; body: string; by_agent: boolean; login: string; created_at: string; replies: DesignNote[] };
export type DesignVersion = { id: string; version: number; label: string; state: "draft" | "pending" | "approved"; created_at: string; approved_at: string | null; approved_by: string | null; frames: number };
export type Design = {
  frames: DesignFrame[]; versions: DesignVersion[];
  review: { id: string; number: number; created_at: string; notes: DesignNote[] } | null;
  reviews: { number: number; notes_count: number; summary: string; done_at: string }[];
};
export type FrameChange = { name: string; kind: "variant" | "page"; a: string | null; b: string | null; changed: boolean };
const post = <T,>(path: string, b: unknown = {}) => call<T>(path, { method: "POST", body: JSON.stringify(b) });
export const getDesign = (id: string) => call<Design>(`/api/sessions/${id}/design`);
export const pinNote = (id: string, n: { frame?: string | null; x?: number | null; y?: number | null; body: string }) => post<Design>(`/api/sessions/${id}/design/notes`, n);
export const replyToNote = (noteId: string, body: string) => post<Design>(`/api/design-notes/${noteId}/replies`, { body });
export const snapshotDesign = (id: string, label = "") => post<Design>(`/api/sessions/${id}/design/versions`, { label });
export const approveDesignVersion = (versionId: string) => post<Design>(`/api/design-versions/${versionId}/approve`);
export const compareDesignVersions = (a: string, b: string) => call<{ from: { version: number }; to: { version: number }; frames: FrameChange[] }>(`/api/design-versions/${a}/compare/${b}`);

// Session chat and notifications (S-27).
export type ChatMention = { kind: "user"; id: string; login: string } | { kind: "agent" };
export type ChatMessage = { id: string; body: string; mentions: ChatMention[]; attachments: unknown[]; created_at: string; who: { id: string; login: string; name: string | null; avatar_url: string | null; agent: boolean } };
export type ChatPerson = { id: string; login: string; name: string | null; avatar_url: string | null };
export type Chat = { messages: ChatMessage[]; people: ChatPerson[]; can_post: boolean; unread: number; last_read: string };
export type AppNotification = { id: string; kind: "mention" | "question" | "message" | "completed"; session_id: string | null; actor: string; title: string; body: string; url: string; created_at: string; read_at: string | null };
export const getChat = (id: string) => call<Chat>(`/api/sessions/${id}/chat`);
export const postChat = (id: string, body: string) => call<{ message: ChatMessage }>(`/api/sessions/${id}/chat`, { method: "POST", body: JSON.stringify({ body }) }).then((d) => d.message);
export const readChat = (id: string, upTo: string) => call<{ unread: number }>(`/api/sessions/${id}/chat/read`, { method: "POST", body: JSON.stringify({ up_to: upTo }) });
export const getNotifications = () => call<{ notifications: AppNotification[] }>("/api/notifications").then((d) => d.notifications);

// Push and notification settings (S-28).
export type NotifyKind = "mention" | "question" | "message" | "completed" | "agent";
export const getPushKey = () => call<{ public_key: string }>("/api/push/key").then((d) => d.public_key);
export const savePushSubscription = (s: PushSubscriptionJSON) => call("/api/push/subscriptions", { method: "POST", body: JSON.stringify(s) });
export const deletePushSubscription = (endpoint: string) => call("/api/push/subscriptions", { method: "DELETE", body: JSON.stringify({ endpoint }) });
export const getNotifySettings = () => call<{ notify: Record<NotifyKind, boolean> }>("/api/me/notification-settings").then((d) => d.notify);
export const saveNotifySettings = (notify: Partial<Record<NotifyKind, boolean>>) =>
  call<{ notify: Record<NotifyKind, boolean> }>("/api/me/notification-settings", { method: "PUT", body: JSON.stringify({ notify }) }).then((d) => d.notify);

// Agent invite links (S-20): a link pasted into an agent lets it ask to join; the link's author
// approves each request.
export type InviteExpiry = "1h" | "1d" | "7d" | "30d" | "never";
export type AgentInvite = { id: string; session_id: string | null; board_id: string; label: string; created_at: string; expires_at: string | null; created_by: string; pending: number; joined: number };
type InviteScope = { session: string } | { board: string };
const invitesPath = (s: InviteScope) => ("session" in s ? `/api/sessions/${s.session}/agent-invites` : `/api/boards/${s.board}/agent-invites`);
export const getAgentInvites = (s: InviteScope) => call<{ invites: AgentInvite[] }>(invitesPath(s)).then((d) => d.invites);
export const createAgentInvite = (s: InviteScope, expires: InviteExpiry) =>
  call<{ invite: AgentInvite; url: string }>(invitesPath(s), { method: "POST", body: JSON.stringify({ expires }) });
export const revokeAgentInvite = (id: string) => call(`/api/agent-invites/${id}`, { method: "DELETE" });

export type AgentRequest = { id: string; agent_name: string; status: "pending" | "approved" | "denied" | "delivered"; board: { id: string; title: string }; session: { id: string; title: string } | null; board_invite: boolean; created_at: string; decided_at: string | null; link_live: boolean };
export const getAgentRequests = () => call<{ requests: AgentRequest[] }>("/api/agent-requests").then((d) => d.requests);
export const getAgentRequest = (id: string) => call<{ request: AgentRequest; sessions: { id: string; title: string; state: string }[] }>(`/api/agent-requests/${id}`);
export const approveAgentRequest = (id: string, session_id?: string) =>
  call<{ request: AgentRequest }>(`/api/agent-requests/${id}/approve`, { method: "POST", body: JSON.stringify(session_id ? { session_id } : {}) }).then((d) => d.request);
export const denyAgentRequest = (id: string) => call<{ request: AgentRequest }>(`/api/agent-requests/${id}/deny`, { method: "POST", body: "{}" }).then((d) => d.request);

export type AgentRules = { markdown: string; custom: boolean; source?: "board" | "org"; org_id?: string };
export const getAgentRules = (boardId: string) => call<{ rules: AgentRules; default: string }>(`/api/boards/${boardId}/rules`);
export const saveAgentRules = (boardId: string, markdown: string | null) =>
  call<{ rules: AgentRules }>(`/api/boards/${boardId}/rules`, { method: "PUT", body: JSON.stringify({ markdown }) }).then((d) => d.rules);

// Orgs (S-23): an org owns its boards, people and groups. A role is a named set of permissions.
export type OrgRole = "superadmin" | "admin" | "member" | "guest";
export type OrgStatus = "active" | "suspended" | "blocked";
export type Permission = "boards.create" | "agents.use" | "members.manage" | "roles.manage" | "rules.edit";
export type OrgSummary = { id: string; name: string; role: OrgRole; status: OrgStatus; members: number; boards: number };
export type OrgMember = { id: string; login: string; name: string | null; avatar_url: string | null; role: OrgRole; status: OrgStatus; added_at: string };
export type OrgDetail = { org: { id: string; name: string; created_at: string }; members: OrgMember[]; groups: Group[]; role: OrgRole; permissions: Permission[]; roles: Record<OrgRole, Permission[]>; permission_names: Record<Permission, string> };
export const getOrgs = () => call<{ orgs: OrgSummary[] }>("/api/orgs").then((d) => d.orgs);
export const createOrg = (name: string) => call<{ org: OrgSummary }>("/api/orgs", { method: "POST", body: JSON.stringify({ name }) }).then((d) => d.org);
export const getOrg = (id: string) => call<OrgDetail>(`/api/orgs/${id}`);
export const inviteToOrg = (id: string, login: string, role: OrgRole) => call<OrgDetail>(`/api/orgs/${id}/members`, { method: "POST", body: JSON.stringify({ login, role }) });
export const updateOrgMember = (id: string, userId: string, change: { role?: OrgRole; status?: OrgStatus }) =>
  call<OrgDetail>(`/api/orgs/${id}/members/${userId}`, { method: "PATCH", body: JSON.stringify(change) });
export const removeOrgMember = (id: string, userId: string) => call<OrgDetail>(`/api/orgs/${id}/members/${userId}`, { method: "DELETE" });
export const createOrgGroup = (id: string, name: string, logins: string[]) => call(`/api/orgs/${id}/groups`, { method: "POST", body: JSON.stringify({ name, logins }) });

// Suspending and blocking on a board, and blocking a watcher from a session (S-23).
export type Blocked = { id: string; login: string; name: string | null; avatar_url: string | null };
export const setBoardMemberStatus = (boardId: string, userId: string, status: "active" | "suspended") =>
  call(`/api/boards/${boardId}/members/${userId}`, { method: "PATCH", body: JSON.stringify({ status }) });
export const getBoardBlocks = (boardId: string) => call<{ blocked: Blocked[] }>(`/api/boards/${boardId}/blocks`).then((d) => d.blocked);
export const blockFromBoard = (boardId: string, userId: string) => call(`/api/boards/${boardId}/blocks/${userId}`, { method: "PUT" });
export const unblockFromBoard = (boardId: string, userId: string) => call(`/api/boards/${boardId}/blocks/${userId}`, { method: "DELETE" });
export const getSessionBlocks = (id: string) => call<{ blocked: Blocked[] }>(`/api/sessions/${id}/blocks`).then((d) => d.blocked);
export const blockWatcher = (id: string, userId: string) => call(`/api/sessions/${id}/blocks/${userId}`, { method: "PUT" });
export const unblockWatcher = (id: string, userId: string) => call(`/api/sessions/${id}/blocks/${userId}`, { method: "DELETE" });
export const getWatchers = (id: string) => call<{ watchers: Watcher[] }>(`/api/sessions/${id}/watchers`).then((d) => d.watchers);

// The org rulebook (S-24). Boards in the org inherit it; only a superadmin edits it.
export type AgentOp = "report" | "ask" | "chat" | "create_sessions" | "split" | "edit_spec" | "change_state" | "upload" | "design" | "draft";
export type SessionCreators = "members" | "owners" | "admins";
export type Area = { id?: string; name: string; description: string; groups: string[] };
export type Rulebook = {
  engagement: string; areas: Area[]; agents: Record<AgentOp, boolean>;
  defaults: { build_mode: BuildMode; board_mode: BoardMode }; sessions: { create: SessionCreators };
  git: { branch_prefix: string; commits: string; pull_requests: string };
};
export type RulebookState = {
  rulebook: Rulebook; version: number; updated_by: string | null; updated_at: string | null; can_edit: boolean;
  agent_ops: Record<AgentOp, string>; session_creators: Record<SessionCreators, string>; default: Rulebook;
};
export const getRulebook = (orgId: string) => call<RulebookState>(`/api/orgs/${orgId}/rulebook`);
export const saveRulebook = (orgId: string, rulebook: Rulebook) => call<RulebookState>(`/api/orgs/${orgId}/rulebook`, { method: "PUT", body: JSON.stringify({ rulebook }) });
