-- S-18: who can talk to a session's agent, and session share links.
-- null means inherit: a session from its board, a board from the system rules.
alter table boards add column session_privacy text check (session_privacy in ('unrestricted', 'restricted'));
alter table sessions add column privacy text check (privacy in ('unrestricted', 'restricted'));

-- Members permitted to talk to the agent in a restricted session.
create table session_permits (
  session_id text not null references sessions(id) on delete cascade,
  user_id text not null references users(id) on delete cascade,
  primary key (session_id, user_id)
);

-- A session share link: view only, or view and talk to the agent. Only the token's hash is stored.
create table session_links (
  id text primary key,
  session_id text not null references sessions(id) on delete cascade,
  hash text not null unique,
  access text not null check (access in ('view', 'talk')),
  created_by text not null references users(id),
  created_at timestamptz not null default now(),
  revoked_at timestamptz
);

-- What a session link gave someone who is not otherwise on the board's session.
create table session_access (
  session_id text not null references sessions(id) on delete cascade,
  user_id text not null references users(id) on delete cascade,
  access text not null check (access in ('view', 'talk')),
  via_link text not null references session_links(id) on delete cascade,
  primary key (session_id, user_id)
);
