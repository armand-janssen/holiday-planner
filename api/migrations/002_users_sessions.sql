-- Accounts and their login sessions (#9).
create table users (
  id bigint generated always as identity primary key,
  -- Trimmed and lowercased before it is stored or looked up.
  username text not null unique,
  name text not null,
  -- An argon2id hash in the PHC string format; the password itself is never stored.
  password_hash text not null,
  is_admin boolean not null default false,
  active boolean not null default true,
  -- Empty means: follow the device.
  language text,
  color_mode text
);

create table sessions (
  -- The SHA-256 of the value in the cookie, so a copy of this table cannot be used to log in.
  id text primary key,
  user_id bigint not null references users (id)
);
