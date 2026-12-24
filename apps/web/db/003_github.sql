-- GitHub tells us when a repository is renamed. Each message is handled once.
create table delivery (id text primary key check (length(id) <= 100), event text not null, received_at timestamptz not null default now());
alter table delivery enable row level security;
alter table delivery force row level security;

-- Returns false when this message was seen before. Projects are found by GitHub's permanent number, never by name.
create function app.github_event(delivery_id text, event_name text, repository bigint, new_name text) returns boolean language plpgsql security definer set search_path = public, pg_temp as $$ begin
  insert into delivery (id, event) values (delivery_id, event_name) on conflict do nothing;
  if not found then return false; end if;
  delete from delivery where received_at < now() - interval '30 days';
  if repository is not null and new_name is not null then
    with moved as (update project set repo = new_name where repo_id = repository and repo is distinct from new_name returning id, org_id)
    insert into audit_log (org_id, action, detail) select org_id, 'project.repository_renamed', jsonb_build_object('project', id, 'repo', new_name) from moved;
  end if;
  return true;
end $$;

-- A guest who signs in with GitHub keeps their teams and passkeys. The better of the two roles wins when both are in the same team.
create function app.move_guest(guest text, person text) returns integer language plpgsql security definer set search_path = public, pg_temp as $$
declare n integer; begin
  if guest = person or not exists (select 1 from "user" where id = guest and "isAnonymous") then return 0; end if;
  insert into member (org_id, user_id, role, joined_at) select org_id, person, role, joined_at from member where user_id = guest
    on conflict (org_id, user_id) do update set role = case when array_position(array['auditor', 'member', 'reviewer', 'owner'], excluded.role) > array_position(array['auditor', 'member', 'reviewer', 'owner'], member.role) then excluded.role else member.role end;
  update passkey set "userId" = person where "userId" = guest;
  update invite set created_by = person where created_by = guest;
  insert into audit_log (org_id, actor, action, detail) select org_id, person, 'member.guest_became_person', '{}' from member where user_id = guest;
  delete from member where user_id = guest;
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function app.github_event(text, text, bigint, text), app.move_guest(text, text) from public;
grant execute on function app.github_event(text, text, bigint, text), app.move_guest(text, text) to crossbleed_app;
