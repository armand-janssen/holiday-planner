-- Crossings (#200): a boat from one harbour to another, as a step of a trip.
create table crossings (
  id bigint generated always as identity primary key,
  trip_id bigint not null references trips (id) on delete cascade,
  -- The two harbours, each with the columns of a stay's place (006, 015, 019).
  from_name text not null,
  from_lat double precision not null,
  from_lon double precision not null,
  from_osm_type text,
  from_osm_id bigint,
  from_address text,
  from_maps_query text,
  to_name text not null,
  to_lat double precision not null,
  to_lon double precision not null,
  to_osm_type text,
  to_osm_id bigint,
  to_address text,
  to_maps_query text,
  constraint crossings_on_earth check (
    from_lat between -90 and 90 and from_lon between -180 and 180 and to_lat between -90 and 90 and to_lon between -180 and 180
  ),
  constraint crossings_osm_complete check (
    (from_osm_type is null) = (from_osm_id is null) and (to_osm_type is null) = (to_osm_id is null)
  ),
  constraint crossings_osm_valid check (
    from_osm_type in ('N', 'W', 'R') and from_osm_id > 0 and to_osm_type in ('N', 'W', 'R') and to_osm_id > 0
  ),
  constraint crossings_maps_query_found check (
    (from_maps_query is null or from_osm_type is not null) and (to_maps_query is null or to_osm_type is not null)
  ),
  -- Calendar dates, the same day or later. The times are local at each harbour; null: not known.
  departure_date date not null,
  arrival_date date not null,
  constraint crossings_not_before_departure check (arrival_date >= departure_date),
  departure_time time,
  arrival_time time
);
-- That a crossing lies within its trip's dates and in no night of a stay or another crossing is
-- kept by the API, which locks the trip while it checks.
create index crossings_trip on crossings (trip_id);
