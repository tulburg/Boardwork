-- S-26: a session's design canvas. The agent adds variants and pages (HTML frames); people pin
-- notes in review sessions the agent addresses and then commits; versions snapshot the frames, and
-- approved versions are kept to compare. Design questions block the session until answered.
create table design_frames (
  id text primary key,
  session_id text not null references sessions(id) on delete cascade,
  name text not null,
  kind text not null check (kind in ('variant', 'page')),
  html text not null,
  width int not null default 1280,
  height int not null default 800,
  position int not null default 0,
  updated_at timestamptz not null default now(),
  unique (session_id, name)
);

create table design_versions (
  id text primary key,
  session_id text not null references sessions(id) on delete cascade,
  version int not null,
  label text not null default '',
  frames jsonb not null,
  state text not null default 'draft' check (state in ('draft', 'pending', 'approved')),
  approved_by text references users(id),
  approved_at timestamptz,
  created_at timestamptz not null default now(),
  unique (session_id, version)
);

create table design_reviews (
  id text primary key,
  session_id text not null references sessions(id) on delete cascade,
  number int not null,
  state text not null default 'open' check (state in ('open', 'done')),
  opened_by text not null references users(id),
  notes_count int not null default 0,
  summary text not null default '',
  created_at timestamptz not null default now(),
  done_at timestamptz,
  unique (session_id, number)
);
-- One open review per session.
create unique index design_reviews_open on design_reviews (session_id) where state = 'open';

create table design_notes (
  id text primary key,
  review_id text not null references design_reviews(id) on delete cascade,
  frame_id text references design_frames(id) on delete set null,
  x real,
  y real,
  body text not null,
  author_id text not null references users(id),
  by_agent boolean not null default false,
  reply_to text references design_notes(id) on delete cascade,
  created_at timestamptz not null default now()
);
create index design_notes_review on design_notes (review_id, created_at);

alter table session_questions add column design boolean not null default false;
alter table session_questions add column design_version text references design_versions(id) on delete set null;
