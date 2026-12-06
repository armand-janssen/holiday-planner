-- The route cache (#19): what OpenRouteService answered for a route, so each route is asked once.
-- It holds the raw result for a profile and knows nothing about trips or travel modes.
create table route_cache (
  -- Both points rounded to 5 decimals (about 1 m): a place that is moved is another route.
  from_lat numeric(7, 5) not null,
  from_lon numeric(8, 5) not null,
  to_lat numeric(7, 5) not null,
  to_lon numeric(8, 5) not null,
  -- OpenRouteService's profile, such as driving-car.
  profile text not null,
  distance_m double precision not null,
  duration_s double precision not null,
  -- The line to draw: a list of {lat, lon}.
  geometry jsonb not null,
  -- Entries never expire; the date is only there for cleaning up by hand.
  calculated_at timestamptz not null default now(),
  primary key (from_lat, from_lon, to_lat, to_lon, profile)
);
