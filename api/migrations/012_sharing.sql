-- Sharing a trip (#25): its members, and the invitation links that make them.

-- The owner is not a member row: a member is someone else the trip is shared with.
create table trip_members (
  trip_id bigint not null references trips (id) on delete cascade,
  user_id bigint not null references users (id),
  -- A code: reader (writer follows in #29).
  permission text not null,
  primary key (trip_id, user_id)
);
-- The trip list looks up the trips a user is a member of.
create index trip_members_user on trip_members (user_id);

create table invites (
  -- The SHA-256 of the token in the link, as for sessions: a copy of this table cannot be used to join.
  token_hash text primary key,
  trip_id bigint not null references trips (id) on delete cascade,
  -- A code: the permission a user who accepts gets.
  permission text not null,
  created_by bigint not null references users (id),
  expires_at timestamptz not null,
  -- Set when the owner revokes the link (#26).
  revoked_at timestamptz
);
create index invites_trip on invites (trip_id);
