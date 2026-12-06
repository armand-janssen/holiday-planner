-- The optional home location of a trip (#14): a place, with latitude and longitude in decimal degrees.
alter table trips
  add column home_name text,
  add column home_lat double precision,
  add column home_lon double precision,
  -- Home is there with all three, or not at all.
  add constraint trips_home_complete check (num_nulls(home_name, home_lat, home_lon) in (0, 3)),
  add constraint trips_home_on_earth check (home_lat between -90 and 90 and home_lon between -180 and 180);
