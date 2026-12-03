-- S-31 (D-19, D-20): design, review and build are stages of each session. A pending session is in
-- drafting, review or ready; it carries its acceptance checks and what its build needs, and it is
-- unowned (no assignee) until someone clicks Build or an agent claims it on an auto board.
alter table sessions add column stage text not null default 'drafting' check (stage in ('drafting', 'review', 'ready'));
alter table sessions add column acceptance jsonb not null default '[]';
alter table sessions add column requirements jsonb not null default '[]';
alter table boards add column agent_limit int not null default 2 check (agent_limit between 1 and 50);
