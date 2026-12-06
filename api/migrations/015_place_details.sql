-- Place details (#62): the OpenStreetMap object a stay's or POI's place was found as in the search,
-- and what OpenStreetMap and Wikidata know about such an object.

-- Null both: the place was made by a map click or typed coordinates, or saved before this.
alter table stays
  -- N (node), W (way) or R (relation).
  add column osm_type text,
  add column osm_id bigint,
  add constraint stays_osm_complete check ((osm_type is null) = (osm_id is null)),
  add constraint stays_osm_valid check (osm_type in ('N', 'W', 'R') and osm_id > 0);
alter table pois
  add column osm_type text,
  add column osm_id bigint,
  add constraint pois_osm_complete check ((osm_type is null) = (osm_id is null)),
  add constraint pois_osm_valid check (osm_type in ('N', 'W', 'R') and osm_id > 0);

-- The details cache: one entry per OpenStreetMap object, whichever trips have it, so a page
-- shows them without asking the services again. An entry with nothing in it says that the
-- services know nothing of the object, until it is 7 days old; a failed lookup is never an entry.
create table place_details (
  osm_type text not null,
  osm_id bigint not null,
  -- The description per UI language that has one: {"nl": "...", "en": "..."}.
  descriptions jsonb not null default '{}',
  -- An absolute http or https address; the API checks that.
  website text,
  -- OpenStreetMap's opening_hours, as written there.
  opening_hours text,
  -- When the services were asked, on the API's clock. Details never expire: a refresh replaces
  -- them once they are 10 minutes old. "Nothing known" is asked again after 7 days.
  fetched_at timestamptz not null default now(),
  primary key (osm_type, osm_id)
);
