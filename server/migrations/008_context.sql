-- S-14: each session keeps a context.md, built from the entries recorded as it works.
create table session_context (
  id bigserial primary key,
  session_id text not null references sessions(id) on delete cascade,
  -- file: a file edited; decision: a decision made; document: an attached document;
  -- output: an output file; state: where the session stands now.
  kind text not null check (kind in ('file', 'decision', 'document', 'output', 'state')),
  text text not null,
  ref text not null default '',
  actor text not null,
  created_at timestamptz not null default now()
);
create index session_context_session on session_context (session_id, id);
