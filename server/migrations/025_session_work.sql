-- S-15: a card shows the agent with its model, and the session's branch with its diff size and PR.
-- The agent working the session reports them as it works.
alter table tokens add column model text;
alter table sessions add column branch text;
alter table sessions add column diff_added int check (diff_added >= 0);
alter table sessions add column diff_removed int check (diff_removed >= 0);
alter table sessions add column pr_url text;
alter table sessions add column pr_number int check (pr_number > 0);
