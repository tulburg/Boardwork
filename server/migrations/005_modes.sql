-- S-10: a board is in design, review or build mode (D-4). A session is a design or a code session,
-- so design mode can let only design sessions run.
alter table boards add column mode text not null default 'design' check (mode in ('design', 'review', 'build'));
alter table sessions add column kind text not null default 'code' check (kind in ('design', 'code'));
