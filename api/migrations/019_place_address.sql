-- The address of a stay's or POI's place, and the text Google Maps looks it up by (#196).

-- Null: not known, or saved before this. The API checks the length and characters of both.
alter table stays
  -- What the user sees, copies and may change.
  add column address text,
  -- The name and address the search found, whatever the user calls the place: only with its OpenStreetMap object.
  add column maps_query text,
  add constraint stays_maps_query_found check (maps_query is null or osm_type is not null);
alter table pois
  add column address text,
  add column maps_query text,
  add constraint pois_maps_query_found check (maps_query is null or osm_type is not null);
