-- Stays (#16): where you sleep during a trip, and from when to when.
create table stays (
  id bigint generated always as identity primary key,
  trip_id bigint not null references trips (id) on delete cascade,
  -- A code: camping, hotel, bnb or other.
  type text not null,
  -- The place, with latitude and longitude in decimal degrees.
  name text not null,
  lat double precision not null,
  lon double precision not null,
  constraint stays_on_earth check (lat between -90 and 90 and lon between -180 and 180),
  -- Calendar dates, without time or time zone.
  arrival_date date not null,
  departure_date date not null,
  constraint stays_at_least_one_night check (departure_date > arrival_date),
  -- No two stays of one trip share a night. The day of departure is not part of the range, so
  -- arriving on the day another stay departs is allowed. The trip as a range of one number,
  -- which needs no extension.
  constraint stays_no_overlap exclude using gist (
    int8range(trip_id, trip_id, '[]') with &&,
    daterange(arrival_date, departure_date) with &&
  )
);
-- That a stay lies within its trip's dates is kept by the API, which locks the trip while it checks.
create index stays_trip on stays (trip_id, arrival_date);
