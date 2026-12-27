-- POI categories (#207): what were six codes in the code, with their names in the translation files,
-- as rows, with eight more.
create table poi_categories (
  -- What a POI names its category by. It never changes; the names and the rest can.
  code text primary key,
  name_nl text not null,
  name_en text not null,
  -- One of POI_ICONS (shared/src/pois.ts): the icon in lists and on the map.
  icon text not null,
  -- The English words an example photo is searched for with; empty: the category says nothing.
  photo_words text not null,
  -- The place in the order, lowest first. Checked per statement, so one update can move several.
  position integer not null constraint poi_categories_position unique deferrable
);

insert into poi_categories (position, code, name_nl, name_en, icon, photo_words) values
  (1, 'museum', 'Museum', 'Museum', 'museum', 'museum'),
  (2, 'sight', 'Bezienswaardigheid', 'Sight', 'castle', 'landmark'),
  (3, 'town', 'Stad of dorp', 'Town or village', 'town', 'old town'),
  (4, 'nature', 'Natuur', 'Nature', 'nature', 'nature'),
  (5, 'viewpoint', 'Uitzichtpunt', 'Viewpoint', 'viewpoint', 'viewpoint'),
  (6, 'beach', 'Strand', 'Beach', 'beach', 'beach'),
  (7, 'activity', 'Activiteit', 'Activity', 'activity', 'amusement park'),
  (8, 'restaurant', 'Restaurant', 'Restaurant', 'restaurant', 'restaurant'),
  (9, 'cafe', 'Café', 'Café', 'cafe', 'cafe'),
  (10, 'winery', 'Wijnhuis', 'Winery', 'winery', 'winery'),
  (11, 'supermarket', 'Supermarkt', 'Supermarket', 'supermarket', 'supermarket'),
  (12, 'shop', 'Winkel', 'Shop', 'shop', 'shop'),
  (13, 'parking', 'Parkeerplaats', 'Parking', 'parking', 'parking'),
  (14, 'other', 'Anders', 'Other', 'other', '');

-- Named, because the API tells by this name that a POI was saved with a category that does not exist.
alter table pois add constraint pois_category_fkey foreign key (category) references poi_categories (code);
