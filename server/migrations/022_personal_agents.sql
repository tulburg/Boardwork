-- A user's personal agent: the one agent paired with their account. Every brief the user sends goes
-- to it, it drafts the board's sessions, and each new brief version goes back to it to revise them.
alter table tokens drop constraint tokens_kind_check;
alter table tokens add constraint tokens_kind_check check (kind in ('user', 'agent', 'drafter', 'personal'));

-- One-time links the user pastes into their agent. Only the hash is stored.
create table agent_pairings (
  id text primary key,
  hash text not null unique,
  user_id text not null references users(id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  used_at timestamptz
);

create table personal_agents (
  user_id text primary key references users(id) on delete cascade,
  token_id text not null references tokens(id),
  name text not null,
  connected_at timestamptz not null default now(),
  last_seen_at timestamptz
);

-- The brief version the agent last finished drafting; a newer version goes back to it.
alter table boards add column drafted_version int;

-- Boards drafted before this count as drafted at their latest version.
update boards b set drafted_version = (select max(version) from board_briefs where board_id = b.id) where draft_state = 'drafted';
