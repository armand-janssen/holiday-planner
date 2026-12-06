-- Day planning (#24): a POI of a stay can be planned on one of the stay's days, in an order.
alter table pois
  -- Null: no day. That the day is one of the stay's is kept by the API, which locks the trip.
  add column day date,
  -- The place within the day, lowest first.
  add column day_order integer,
  add constraint pois_day_with_stay check (day is null or stay_id is not null),
  add constraint pois_day_with_order check ((day is null) = (day_order is null));

-- A POI that gets another stay, or none (also when its stay is removed), loses its day.
create function pois_day_follows_stay() returns trigger language plpgsql as $$
begin
  if new.stay_id is distinct from old.stay_id then
    new.day := null;
    new.day_order := null;
  end if;
  return new;
end
$$;
create trigger pois_day_follows_stay before update of stay_id on pois
  for each row execute function pois_day_follows_stay();
