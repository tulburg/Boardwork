-- S-22: a drafting agent works a whole board with a board-scoped token; it creates sections (by
-- feature or area, D-3) and the board's sessions. Agents split sessions into children, which the
-- timeline records.
alter table tokens add column board_id text references boards(id) on delete cascade;
alter table tokens drop constraint tokens_kind_check;
alter table tokens add constraint tokens_kind_check check (kind in ('user', 'agent', 'drafter'));
alter table tokens drop constraint tokens_check;
alter table tokens add constraint tokens_scope check ((kind = 'agent') = (session_id is not null) and (kind = 'drafter') = (board_id is not null));

-- Losing write access to a board also revokes its author's drafting tokens there.
create or replace function revoke_agent_tokens_on_access_loss() returns trigger language plpgsql as $$
declare b text; u text;
begin
  if tg_op = 'DELETE' then b := old.board_id; u := old.user_id;
  elsif new.role = 'watcher' and old.role <> 'watcher' then b := new.board_id; u := new.user_id;
  else return new; end if;
  update tokens set revoked_at = now()
    where kind in ('agent', 'drafter') and user_id = u and revoked_at is null
      and (board_id = b or session_id in (select id from sessions where board_id = b));
  return coalesce(new, old);
end $$;

create table board_sections (
  id text primary key,
  board_id text not null references boards(id) on delete cascade,
  title text not null,
  position int not null default 0,
  created_at timestamptz not null default now()
);
create index board_sections_board on board_sections (board_id, position);
alter table sessions add column section_id text references board_sections(id) on delete set null;

alter table timeline_entries drop constraint timeline_entries_kind_check;
alter table timeline_entries add constraint timeline_entries_kind_check
  check (kind in ('report', 'step', 'todo', 'decision', 'question', 'comment', 'message', 'reply', 'design', 'split'));
