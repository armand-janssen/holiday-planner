-- Login protection (#10): sessions expire, and failed logins are counted.

-- Sessions from before this migration have no expiry time, so they are deleted:
-- everyone logs in once more.
delete from sessions;
alter table sessions add column expires_at timestamptz not null;

-- Failed logins only. A username and client address are locked while too many of these are recent.
create table login_attempts (
  id uuid primary key,
  -- As typed, trimmed and lowercased: it need not belong to a user.
  username text not null,
  client_address text not null,
  attempted_at timestamptz not null
);
create index login_attempts_combination on login_attempts (username, client_address);
