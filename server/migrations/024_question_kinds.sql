-- D-21: questions are answered on the session card. A question is open text, one choice, or
-- several choices; choice questions carry their options and may suggest one.
alter table session_questions add column kind text not null default 'text' check (kind in ('text', 'choice', 'multi'));
alter table session_questions add column options jsonb not null default '[]';
alter table session_questions add column suggested int;
alter table session_questions add column choices jsonb;
