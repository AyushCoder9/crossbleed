-- A run now reports its steps while it works, can fail with a reason, and may be a strength test instead of a check.
alter table run add column kind text not null default 'check' check (kind in ('check', 'strength'));
alter table run add column steps jsonb;
alter table run add column heard_at timestamptz;
alter table run add column problem text;
alter table run drop constraint run_status_check;
alter table run add constraint run_status_check check (status in ('running', 'finished', 'failed'));
create index on run (project_id, kind, started_at desc);
-- Every query now names the kind, so the older index is not used any more.
drop index run_project_id_started_at_idx;
