-- S-28: browser push subscriptions, and which events notify each user.
create table push_subscriptions (
  id text primary key,
  user_id text not null references users(id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  created_at timestamptz not null default now()
);
create index push_subscriptions_user on push_subscriptions (user_id);

-- No row means on: every event notifies until the user turns it off.
create table notification_prefs (
  user_id text not null references users(id) on delete cascade,
  kind text not null check (kind in ('mention', 'question', 'message', 'completed')),
  enabled boolean not null,
  primary key (user_id, kind)
);
