-- A stay can be without dates (#236): it is no step of the journey, so it shares no night with another stay.
alter table stays
  alter column arrival_date drop not null,
  alter column departure_date drop not null,
  add constraint stays_both_dates_or_neither check ((arrival_date is null) = (departure_date is null)),
  -- The rule of 006_stays.sql, for stays with dates: a range without its ends would be every day.
  drop constraint stays_no_overlap,
  add constraint stays_no_overlap exclude using gist (
    int8range(trip_id, trip_id, '[]') with &&,
    daterange(arrival_date, departure_date) with &&
  ) where (arrival_date is not null);
