-- The area cache (#23): what OpenRouteService answered for the area reachable from a place, so each is asked once.
create table isochrone_cache (
  -- The location rounded to 5 decimals (about 1 m), as in route_cache.
  lat numeric(7, 5) not null,
  lon numeric(8, 5) not null,
  -- OpenRouteService's profile, such as driving-car.
  profile text not null,
  minutes integer not null,
  -- The area to draw: a list of rings, each a list of {lat, lon}. Null: OpenRouteService has no area from there.
  area jsonb,
  -- Entries never expire; the date is only there for cleaning up by hand.
  calculated_at timestamptz not null default now(),
  primary key (lat, lon, profile, minutes)
);
