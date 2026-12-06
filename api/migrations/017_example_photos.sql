-- Example photos (#63): a photo from Pixabay that someone who may edit the trip chose for a stay or
-- POI, shown as an example when its place has no picture of its own. One per place. The file is in
-- the picture folder (PICTURES_DIR) with the place pictures, under a name the API made up.
create table example_photos (
  -- The place it belongs to: exactly one of the two while the place exists. When the place (or its
  -- trip) is removed both become null, and the API removes the row and its file right after.
  stay_id bigint unique references stays (id) on delete set null,
  poi_id bigint unique references pois (id) on delete set null,
  -- "<uuid>.jpg", "<uuid>.png" or "<uuid>.webp", and its type judged from the bytes.
  file text not null,
  type text not null,
  -- The photographer's name as plain text, and the photo's page on Pixabay (https://pixabay.com/...) or null.
  photographer text not null,
  page text,
  pixabay_id bigint not null,
  constraint example_photos_one_place check (num_nonnulls(stay_id, poi_id) <= 1)
);
