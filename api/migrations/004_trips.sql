-- Trips (#13).
create table trips (
  id bigint generated always as identity primary key,
  owner_id bigint not null references users (id),
  name text not null,
  -- Calendar dates, without time or time zone.
  start_date date not null,
  end_date date not null,
  constraint trips_end_not_before_start check (end_date >= start_date),
  -- A code: car, caravan or camper.
  travel_mode text not null
);
create index trips_owner on trips (owner_id);
-- Tables of what is in a trip reference trips (id) with "on delete cascade": deleting a trip deletes it all.
