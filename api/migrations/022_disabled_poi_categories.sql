-- A category that is not offered any more; the POIs that have it keep it.
alter table poi_categories add column disabled boolean not null default false;
