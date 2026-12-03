-- S-11: boards open up by invitation (one person or a user group) or by share link.
create table user_groups (
  id text primary key,
  name text not null,
  owner_id text not null references users(id) on delete cascade,
  created_at timestamptz not null default now()
);
create table user_group_members (
  group_id text not null references user_groups(id) on delete cascade,
  user_id text not null references users(id) on delete cascade,
  primary key (group_id, user_id)
);

-- A share link opens a board watch-only or with full access. Only the token's hash is stored.
create table board_links (
  id text primary key,
  board_id text not null references boards(id) on delete cascade,
  hash text not null unique,
  access text not null check (access in ('watch', 'full')),
  created_by text not null references users(id),
  created_at timestamptz not null default now(),
  revoked_at timestamptz
);
create index board_links_board on board_links (board_id);

-- Members who came in through a link lose the board when the link is revoked.
alter table board_members add column via_link text references board_links(id) on delete set null;
