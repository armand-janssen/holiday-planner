-- Managing a trip's links (#26): a link in the owner's list and in a revoke request is named by
-- this id, so neither the token nor its hash ever leaves the API. Existing links get one too.
alter table invites add column id bigint generated always as identity unique;
