-- S-8: board settings, the brief's versions, and uploaded files.
alter table boards add column build_mode text not null default 'approval' check (build_mode in ('approval', 'auto'));
alter table boards add column visibility text not null default 'private' check (visibility in ('private'));
-- The brief waits for a drafting agent until one picks it up (S-22).
alter table boards add column draft_state text not null default 'none' check (draft_state in ('none', 'waiting', 'drafting', 'drafted'));

create table board_briefs (
  board_id text not null references boards(id) on delete cascade,
  version int not null,
  markdown text not null,
  attachments jsonb not null default '[]',
  author_id text not null references users(id),
  created_at timestamptz not null default now(),
  primary key (board_id, version)
);

create table uploads (
  id text primary key,
  owner_id text not null references users(id),
  board_id text references boards(id) on delete cascade,
  name text not null,
  type text not null,
  size bigint not null,
  created_at timestamptz not null default now()
);
create index uploads_board on uploads (board_id);
