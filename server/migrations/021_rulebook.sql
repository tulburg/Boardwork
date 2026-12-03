-- S-24: each org's rulebook. Boards in the org inherit it; only a superadmin edits it. Every
-- version is kept. Boards and sessions can belong to one of the rulebook's areas.
create table org_rulebooks (
  org_id text not null references orgs(id) on delete cascade,
  version int not null,
  rules jsonb not null,
  updated_by text not null references users(id),
  updated_at timestamptz not null default now(),
  primary key (org_id, version)
);

alter table boards add column area text;
alter table sessions add column area text;
