-- S-16: everything that happened in a session, in order.
create table timeline_entries (
  id bigserial primary key,
  session_id text not null references sessions(id) on delete cascade,
  -- Agent kinds: report, step, todo, decision, question, comment, reply, design. People post messages.
  kind text not null check (kind in ('report', 'step', 'todo', 'decision', 'question', 'comment', 'message', 'reply', 'design')),
  author_id text not null references users(id),
  by_agent boolean not null,
  body text not null default '',
  data jsonb not null default '{}',
  reply_to bigint references timeline_entries(id) on delete cascade,
  created_at timestamptz not null default now()
);
create index timeline_entries_session on timeline_entries (session_id, id);
