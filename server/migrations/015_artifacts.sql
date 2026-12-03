-- S-25: files an agent generates belong to its session, and list in the artifacts viewer.
alter table uploads add column session_id text references sessions(id) on delete cascade;
create index uploads_session on uploads (session_id);
