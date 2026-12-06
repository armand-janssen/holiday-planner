-- Place pictures (#66): the picture of an OpenStreetMap object from Wikimedia Commons, kept with
-- its details. The file is in the picture folder (PICTURES_DIR) under a name the API made up;
-- the row says which file and the credit shown under it:
-- {"file": "<uuid>.jpg", "type": "image/jpeg", "author": "...", "licence": "...", "licenceUrl": "..." | null, "page": "..." | null}.
-- Null: the object has no picture (yet). An object whose last stay or POI is gone loses its row,
-- and its file, so the picture goes with the place.
alter table place_details add column picture jsonb;

-- Details cached before this change were fetched without a picture: forgotten once, so each place
-- gets its picture on the next view.
delete from place_details;

-- For that clean-up: which objects stays and POIs still refer to.
create index stays_osm on stays (osm_type, osm_id) where osm_type is not null;
create index pois_osm on pois (osm_type, osm_id) where osm_type is not null;
