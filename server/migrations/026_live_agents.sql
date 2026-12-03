-- D-23: a personal agent works only while it holds a live connection. Session tokens it takes with
-- start are marked, so building a session needs the connection too.
alter table tokens add column via_personal boolean not null default false;
