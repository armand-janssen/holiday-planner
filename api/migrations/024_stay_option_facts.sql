-- What is written down about an option of a stay (#224). All optional: the options there are get none.
alter table stay_options
  -- For the whole stay, in whole euro cents.
  add column price_cents integer,
  add column notes text,
  -- An absolute http or https address; the API checks that, as for a POI.
  add column url text,
  -- A code: asked, available, full or booked.
  add column availability text,
  add constraint stay_options_price_in_range check (price_cents between 0 and 9999999);
