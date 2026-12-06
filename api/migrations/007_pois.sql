-- Points of interest (#17): places to visit during a trip, assigned to one of its stays or to none.

-- What a POI's stay reference points at: a stay together with its trip.
alter table stays add constraint stays_trip_and_id unique (trip_id, id);

create table pois (
  id bigint generated always as identity primary key,
  trip_id bigint not null,
  -- Named, because the API tells by this name that a POI was saved for a trip that is gone.
  constraint pois_trip_id_fkey foreign key (trip_id) references trips (id) on delete cascade,
  -- Null: not assigned to a stay.
  stay_id bigint,
  -- The stay is one of the POI's own trip. Removing the stay keeps the POI and empties only
  -- `stay_id`: the POI is then unassigned, still in its trip.
  constraint pois_stay_of_same_trip foreign key (trip_id, stay_id) references stays (trip_id, id) on delete set null (stay_id),
  -- The place, with latitude and longitude in decimal degrees.
  name text not null,
  lat double precision not null,
  lon double precision not null,
  constraint pois_on_earth check (lat between -90 and 90 and lon between -180 and 180),
  -- A code: museum, parking, restaurant, viewpoint, shop or other.
  category text not null,
  -- An absolute http or https address; the API checks that.
  url text,
  notes text,
  -- A code for how the location was chosen: search, map-click or coordinates.
  source text not null
);
create index pois_trip on pois (trip_id, id);
-- Removing a stay looks up its POIs.
create index pois_stay on pois (stay_id);
