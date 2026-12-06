-- The route cache also keeps that OpenRouteService found no route between two points (#20):
-- an entry without a distance, a duration and a line. The entries that are there stay as they are.
alter table route_cache
  alter column distance_m drop not null,
  alter column duration_s drop not null,
  alter column geometry drop not null,
  add constraint route_cache_route_or_none check ((distance_m is null) = (duration_s is null) and (distance_m is not null or geometry is null));
