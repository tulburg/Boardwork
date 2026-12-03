-- S-20: agent invite links. Pasting one into an agent tells it how to join; the link's author
-- approves each join, and the agent gets a session token acting for that author.

-- An invite opens one session, or one board (the author picks the session when approving).
create table agent_invites (
  id text primary key,
  hash text not null unique,
  session_id text references sessions(id) on delete cascade,
  board_id text not null references boards(id) on delete cascade,
  created_by text not null references users(id) on delete cascade,
  label text not null default '',
  created_at timestamptz not null default now(),
  expires_at timestamptz,
  revoked_at timestamptz
);
create index agent_invites_board on agent_invites (board_id);

-- An agent asking to join through an invite. Only the hash of its polling secret is stored; the
-- token is issued when the agent collects it after approval, and only once.
create table agent_requests (
  id text primary key,
  invite_id text not null references agent_invites(id) on delete cascade,
  secret_hash text not null unique,
  agent_name text not null default '',
  status text not null default 'pending' check (status in ('pending', 'approved', 'denied', 'delivered')),
  session_id text references sessions(id) on delete cascade,
  token_id text,
  decided_by text references users(id),
  created_at timestamptz not null default now(),
  decided_at timestamptz
);
create index agent_requests_invite on agent_requests (invite_id);

-- The board's rules of engagement; null means the default rules.
alter table boards add column agent_rules text;

-- Tokens issued through an invite, and when their agent loaded the rules.
alter table tokens add column invite_id text references agent_invites(id) on delete set null;
alter table tokens add column rules_at timestamptz;

-- A join request notifies the invite's author.
alter table notifications drop constraint notifications_kind_check;
alter table notifications add constraint notifications_kind_check check (kind in ('mention', 'question', 'message', 'completed', 'agent'));
alter table notification_prefs drop constraint notification_prefs_kind_check;
alter table notification_prefs add constraint notification_prefs_kind_check check (kind in ('mention', 'question', 'message', 'completed', 'agent'));
