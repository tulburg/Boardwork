-- S-7: a board keeps the brief it was made from, and when it last changed (for ordering the dashboard).
alter table boards add column brief text not null default '';
alter table boards add column updated_at timestamptz not null default now();
create index sessions_board_state on sessions (board_id, state);
