-- S-27: every session has a chat for the people and agents in it. Mentions notify the mentioned
-- user, or the session's agent. Notifications are stored here; S-28 delivers them.
create table chat_messages (
  id bigserial primary key,
  session_id text not null references sessions(id) on delete cascade,
  author_id text not null references users(id),
  by_agent boolean not null default false,
  body text not null,
  mentions jsonb not null default '[]',
  attachments jsonb not null default '[]',
  created_at timestamptz not null default now()
);
create index chat_messages_session on chat_messages (session_id, id);

create table chat_reads (
  session_id text not null references sessions(id) on delete cascade,
  user_id text not null references users(id) on delete cascade,
  last_read bigint not null default 0,
  primary key (session_id, user_id)
);

-- for_agent: meant for the agent working the session (its user is whoever it acts for).
create table notifications (
  id bigserial primary key,
  user_id text not null references users(id) on delete cascade,
  for_agent boolean not null default false,
  session_id text references sessions(id) on delete cascade,
  kind text not null check (kind in ('mention', 'question', 'message', 'completed')),
  actor text not null,
  title text not null,
  body text not null default '',
  url text not null default '',
  created_at timestamptz not null default now(),
  read_at timestamptz
);
create index notifications_user on notifications (user_id, for_agent, id desc);
