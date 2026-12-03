-- S-12: the session model and lifecycle.
alter table sessions add column assignee_id text references users(id) on delete set null;
alter table sessions add column parent_id text references sessions(id) on delete set null;
-- On approval-required boards, a user approves a session before their agent can queue it (D-6).
alter table sessions add column approved_by text references users(id) on delete set null;
alter table sessions add column approved_at timestamptz;

create table session_dependencies (
  session_id text not null references sessions(id) on delete cascade,
  depends_on text not null references sessions(id) on delete cascade,
  primary key (session_id, depends_on),
  check (session_id <> depends_on)
);

-- Every state change, with who made it.
create table session_state_log (
  id bigserial primary key,
  session_id text not null references sessions(id) on delete cascade,
  from_state text not null,
  to_state text not null,
  actor text not null,
  at timestamptz not null default now()
);
create index session_state_log_session on session_state_log (session_id, id);
