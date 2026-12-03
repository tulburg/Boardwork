-- S-13: every session carries a spec.md. Once build starts, each change is a new version that
-- records who changed it and why.
alter table sessions add column started_at timestamptz;
update sessions set started_at = created_at where state in ('active', 'blocked', 'completed');

create table session_specs (
  session_id text not null references sessions(id) on delete cascade,
  version int not null,
  markdown text not null,
  author_id text not null references users(id),
  by_agent boolean not null default false,
  -- draft: written before build; redirect: changes what the session is about; update: refines it.
  reason text not null default 'draft' check (reason in ('draft', 'redirect', 'update')),
  note text not null default '',
  created_at timestamptz not null default now(),
  primary key (session_id, version)
);

-- A session's spec.md starts from its title and description, however the session is created.
create function session_spec_v1() returns trigger language plpgsql as $$
begin
  insert into session_specs (session_id, version, markdown, author_id)
  values (new.id, 1, '# ' || new.title || case when new.description <> '' then E'\n\n' || new.description else '' end || E'\n', new.author_id);
  return new;
end $$;
create trigger session_spec_v1 after insert on sessions for each row execute function session_spec_v1();

insert into session_specs (session_id, version, markdown, author_id)
select id, 1, '# ' || title || case when description <> '' then E'\n\n' || description else '' end || E'\n', author_id from sessions;
