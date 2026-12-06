-- Header photos (#67, FR-82): a trip's own header image, chosen from Pixabay like an example photo
-- (FR-19) and kept in the same table and picture folder. One per trip. When the trip is removed the
-- column becomes null, and the API removes the row and its file right after, as for a place.
alter table example_photos add column trip_id bigint unique references trips (id) on delete set null;
alter table example_photos drop constraint example_photos_one_place;
alter table example_photos add constraint example_photos_one_owner check (num_nonnulls(stay_id, poi_id, trip_id) <= 1);
