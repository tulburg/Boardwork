-- D-24: every acceptance check is verified before a session is completed, and the finished work is
-- shown in screenshots. A verification says what was run or looked at, whether the check passed, and
-- may carry a screenshot (an image uploaded to the session). The latest one per check counts.
create table session_verifications (
  id bigserial primary key,
  session_id text not null references sessions(id) on delete cascade,
  check_index int not null check (check_index >= 0),
  check_text text not null,
  passed boolean not null,
  how text not null,
  screenshot_id text references uploads(id) on delete set null,
  author_id text not null references users(id),
  by_agent boolean not null default false,
  created_at timestamptz not null default now()
);
create index session_verifications_session on session_verifications (session_id, check_index, id desc);
