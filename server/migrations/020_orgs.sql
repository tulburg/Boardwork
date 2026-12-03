-- S-23 (decision D-16): an org owns its boards, users, groups and rulebook, with one or more
-- superadmins; a user can belong to several orgs. Boards made before orgs, or outside one, stay
-- personal (org_id null).
create table orgs (
  id text primary key,
  name text not null,
  created_by text not null references users(id),
  created_at timestamptz not null default now()
);

-- role: superadmin, admin, member or guest. status: active, suspended (access paused, membership
-- kept) or blocked (no access, and cannot be invited back until unblocked).
create table org_members (
  org_id text not null references orgs(id) on delete cascade,
  user_id text not null references users(id) on delete cascade,
  role text not null check (role in ('superadmin', 'admin', 'member', 'guest')),
  status text not null default 'active' check (status in ('active', 'suspended', 'blocked')),
  invited_by text references users(id),
  added_at timestamptz not null default now(),
  primary key (org_id, user_id)
);
create index org_members_user on org_members (user_id);

alter table boards add column org_id text references orgs(id) on delete cascade;
create index boards_org on boards (org_id);
alter table user_groups add column org_id text references orgs(id) on delete cascade;

-- A board member can be suspended from one board; a blocked user is removed and cannot rejoin it.
alter table board_members add column status text not null default 'active' check (status in ('active', 'suspended'));
create table board_blocks (
  board_id text not null references boards(id) on delete cascade,
  user_id text not null references users(id) on delete cascade,
  blocked_by text not null references users(id),
  created_at timestamptz not null default now(),
  primary key (board_id, user_id)
);

-- A user blocked from watching one session.
create table session_blocks (
  session_id text not null references sessions(id) on delete cascade,
  user_id text not null references users(id) on delete cascade,
  blocked_by text not null references users(id),
  created_at timestamptz not null default now(),
  primary key (session_id, user_id)
);
