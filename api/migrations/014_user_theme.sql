-- The theme a user chose (#61): one of the codes in THEMES of the shared package. A user who
-- has not chosen gets the standard look.
alter table users add column theme text not null default 'default';
