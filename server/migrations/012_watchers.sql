-- S-19: members watch the sessions they care about; watched sessions make up their workspace.
create table session_watchers (
  session_id text not null references sessions(id) on delete cascade,
  user_id text not null references users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (session_id, user_id)
);
create index session_watchers_user on session_watchers (user_id, created_at);
