-- S-17: an agent blocks its session with a question; answering the last one unblocks it.
create table session_questions (
  id text primary key,
  session_id text not null references sessions(id) on delete cascade,
  entry_id bigint not null references timeline_entries(id) on delete cascade,
  -- Who is asked: the session's author, its supervisor (the board's owner) or its watchers.
  target text not null check (target in ('author', 'supervisor', 'watchers')),
  -- Decision questions need a user with access to the session; other blockers are open to all viewers.
  decision boolean not null,
  text text not null,
  asked_by text not null references users(id),
  -- The state to return to once every open question is answered.
  previous_state text not null check (previous_state in ('pending', 'queued', 'active', 'completed')),
  answer text,
  answered_by text references users(id),
  answered_at timestamptz,
  created_at timestamptz not null default now()
);
create index session_questions_open on session_questions (session_id) where answer is null;
