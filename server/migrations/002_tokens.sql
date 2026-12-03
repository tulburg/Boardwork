-- S-3: tokens get a short public id for listing and revoking, and agent tokens die with their
-- session or with their author's access to its board.
alter table tokens add column id text;
update tokens set id = substr(hash, 1, 16) where id is null;
alter table tokens alter column id set not null;
create unique index tokens_id on tokens (id);

create function revoke_agent_tokens_on_complete() returns trigger language plpgsql as $$
begin
  if new.state = 'completed' and old.state <> 'completed' then
    update tokens set revoked_at = now() where session_id = new.id and revoked_at is null;
  end if;
  return new;
end $$;
create trigger sessions_complete_revokes after update of state on sessions
  for each row execute function revoke_agent_tokens_on_complete();

-- Losing write access to a board (removed, or made a watcher) revokes that author's agent tokens there.
create function revoke_agent_tokens_on_access_loss() returns trigger language plpgsql as $$
declare b text; u text;
begin
  if tg_op = 'DELETE' then b := old.board_id; u := old.user_id;
  elsif new.role = 'watcher' and old.role <> 'watcher' then b := new.board_id; u := new.user_id;
  else return new; end if;
  update tokens set revoked_at = now()
    where kind = 'agent' and user_id = u and revoked_at is null
      and session_id in (select id from sessions where board_id = b);
  return coalesce(new, old);
end $$;
create trigger members_change_revokes after update of role or delete on board_members
  for each row execute function revoke_agent_tokens_on_access_loss();
