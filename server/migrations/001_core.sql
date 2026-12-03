-- Core tables every feature builds on. Later specs add their own migrations.
create table users (
  id text primary key,
  login text not null unique,
  name text not null,
  avatar_url text,
  created_at timestamptz not null default now()
);

create table boards (
  id text primary key,
  title text not null,
  owner_id text not null references users(id),
  created_at timestamptz not null default now()
);

-- role: owner, member (can act) or watcher (view only).
create table board_members (
  board_id text not null references boards(id) on delete cascade,
  user_id text not null references users(id) on delete cascade,
  role text not null check (role in ('owner', 'member', 'watcher')),
  added_at timestamptz not null default now(),
  primary key (board_id, user_id)
);

create table sessions (
  id text primary key,
  board_id text not null references boards(id) on delete cascade,
  title text not null,
  description text not null default '',
  state text not null default 'pending' check (state in ('pending', 'queued', 'active', 'blocked', 'completed')),
  author_id text not null references users(id),
  created_at timestamptz not null default now()
);

-- Access tokens. A user token acts as its user; an agent token acts for its author inside one session.
create table tokens (
  hash text primary key,
  kind text not null check (kind in ('user', 'agent')),
  user_id text not null references users(id) on delete cascade,
  session_id text references sessions(id) on delete cascade,
  label text not null default '',
  created_at timestamptz not null default now(),
  revoked_at timestamptz,
  check ((kind = 'agent') = (session_id is not null))
);

-- Every realtime event, kept so a reconnecting client can replay what it missed.
create table events (
  id bigserial primary key,
  room text not null,
  type text not null,
  actor text not null,
  data jsonb not null default '{}',
  at timestamptz not null default now()
);
create index events_room_id on events (room, id);
