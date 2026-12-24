-- Better Auth's own tables
create table "user" (id text primary key, name text not null, email text not null unique, "emailVerified" boolean not null default false, image text, "isAnonymous" boolean default false, "createdAt" timestamptz not null default now(), "updatedAt" timestamptz not null default now());
create table session (id text primary key, "expiresAt" timestamptz not null, token text not null unique, "createdAt" timestamptz not null default now(), "updatedAt" timestamptz not null default now(), "ipAddress" text, "userAgent" text, "userId" text not null references "user" on delete cascade);
create table account (id text primary key, "accountId" text not null, "providerId" text not null, "userId" text not null references "user" on delete cascade, "accessToken" text, "refreshToken" text, "idToken" text, "accessTokenExpiresAt" timestamptz, "refreshTokenExpiresAt" timestamptz, scope text, password text, "createdAt" timestamptz not null default now(), "updatedAt" timestamptz not null default now());
create table verification (id text primary key, identifier text not null, value text not null, "expiresAt" timestamptz not null, "createdAt" timestamptz not null default now(), "updatedAt" timestamptz not null default now());
create table passkey (id text primary key, name text, "publicKey" text not null, "userId" text not null references "user" on delete cascade, "credentialID" text not null, counter integer not null, "deviceType" text not null, "backedUp" boolean not null, transports text, "createdAt" timestamptz, aaguid text);
create table "rateLimit" (id text primary key, key text not null unique, count integer not null, "lastRequest" bigint not null);
create index on session ("userId"); create index on account ("userId"); create index on passkey ("userId"); create index on verification (identifier);

create table org (id uuid primary key default gen_random_uuid(), name text not null check (length(name) between 1 and 80), created_at timestamptz not null default now());
create table member (org_id uuid not null references org on delete cascade, user_id text not null references "user" on delete cascade, role text not null check (role in ('owner', 'reviewer', 'member', 'auditor')), joined_at timestamptz not null default now(), primary key (org_id, user_id));
create table invite (id uuid primary key default gen_random_uuid(), org_id uuid not null references org on delete cascade, token_hash text not null unique, role text not null check (role in ('reviewer', 'member', 'auditor')), created_by text not null references "user" on delete cascade, expires_at timestamptz not null, used_at timestamptz);
create table project (id uuid primary key default gen_random_uuid(), org_id uuid not null references org on delete cascade, name text not null check (length(name) between 1 and 80), repo text, repo_id bigint, default_branch text not null default 'main', is_public boolean not null default false, created_at timestamptz not null default now());
create table run (id uuid primary key default gen_random_uuid(), org_id uuid not null references org on delete cascade, project_id uuid not null references project on delete cascade, status text not null default 'running' check (status in ('running', 'finished')), commit_sha text, branch text, pull_request integer, tool text, pass boolean, open_count integer, closed_count integer, gap_count integer, requests integer, result jsonb, started_at timestamptz not null default now(), finished_at timestamptz);
create table opening (project_id uuid not null references project on delete cascade, org_id uuid not null references org on delete cascade, fact text not null, finding_id text not null, viewer text not null, whose text not null, can text not null, what text not null, place text not null, found_by text, state text not null, first_run uuid references run on delete set null, last_run uuid references run on delete set null, first_seen timestamptz not null default now(), last_seen timestamptz not null default now(), closed_at timestamptz, primary key (project_id, fact));
create table access_line (id bigint generated always as identity primary key, org_id uuid not null references org on delete cascade, project_id uuid not null references project on delete cascade, fact text not null, viewer text not null, whose text not null, can text not null, what text not null, place text not null, outsider boolean not null default false, note jsonb, valid_from timestamptz not null, valid_until timestamptz);
create table evidence (id uuid primary key default gen_random_uuid(), org_id uuid not null references org on delete cascade, project_id uuid not null references project on delete cascade, run_id uuid references run on delete set null, pack text not null, sha256 text not null, signature text not null, created_by text, created_at timestamptz not null default now());
create table audit_log (id bigint generated always as identity primary key, org_id uuid not null references org on delete cascade, at timestamptz not null default now(), actor text, action text not null, detail jsonb not null default '{}');
create index on member (user_id); create index on project (org_id); create index on run (project_id, started_at desc); create index on access_line (project_id, valid_until); create unique index on access_line (project_id, fact) where valid_until is null; create index on evidence (project_id); create index on audit_log (org_id, id desc);

-- Every row belongs to one team. The setting lasts for one transaction, so it can never leak into the next request.
create schema if not exists app;
create function app.org() returns uuid language sql stable as $$ select nullif(current_setting('app.org', true), '')::uuid $$;
create function app.public_project() returns uuid language sql stable as $$ select nullif(current_setting('app.public_project', true), '')::uuid $$;

do $$ declare t text; begin
  foreach t in array array['member', 'invite', 'project', 'run', 'opening', 'access_line', 'evidence', 'audit_log'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy team on %I using (org_id = app.org()) with check (org_id = app.org())', t);
  end loop;
end $$;
alter table org enable row level security; alter table org force row level security;
create policy team on org using (id = app.org()) with check (id = app.org());
create policy shown on project for select using (id = app.public_project() and is_public);
create policy shown on run for select using (project_id = app.public_project());
create policy shown on opening for select using (project_id = app.public_project());
create policy shown on access_line for select using (project_id = app.public_project());

-- The few questions that must be answered before a team is known. Each returns the least it can.
create function app.my_teams(who text) returns table (id uuid, name text, role text) language sql stable security definer set search_path = public, pg_temp as $$ select o.id, o.name, m.role from org o join member m on m.org_id = o.id where m.user_id = who order by o.created_at $$;
create function app.role_in(team uuid, who text) returns text language sql stable security definer set search_path = public, pg_temp as $$ select role from member where org_id = team and user_id = who $$;
create function app.find_project(p uuid) returns table (org_id uuid, repo_id bigint, is_public boolean) language sql stable security definer set search_path = public, pg_temp as $$ select org_id, repo_id, is_public from project where id = p $$;
create function app.project_of_run(r uuid) returns uuid language sql stable security definer set search_path = public, pg_temp as $$ select project_id from run where id = r $$;
create function app.project_of_evidence(e uuid) returns uuid language sql stable security definer set search_path = public, pg_temp as $$ select project_id from evidence where id = e $$;
create function app.use_invite(hash text, who text) returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare i invite; begin
  update invite set used_at = now() where token_hash = hash and used_at is null and expires_at > now() returning * into i;
  if i.id is null then return null; end if;
  insert into member (org_id, user_id, role) values (i.org_id, who, i.role) on conflict do nothing;
  insert into audit_log (org_id, actor, action, detail) values (i.org_id, who, 'member.joined', jsonb_build_object('role', i.role));
  return i.org_id;
end $$;
create function app.new_team(team_name text, who text) returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare t uuid; begin
  if (select count(*) from member where user_id = who and role = 'owner') >= 5 then return null; end if;
  insert into org (name) values (team_name) returning id into t;
  insert into member (org_id, user_id, role) values (t, who, 'owner');
  insert into audit_log (org_id, actor, action, detail) values (t, who, 'team.created', jsonb_build_object('name', team_name));
  return t;
end $$;
create function app.erase_team(team uuid, who text) returns boolean language plpgsql security definer set search_path = public, pg_temp as $$ begin
  if (select role from member where org_id = team and user_id = who) is distinct from 'owner' then return false; end if;
  delete from org where id = team; return true;
end $$;

-- The web server signs in as this user: no ownership, no bypass, and an audit log it can add to but never change.
grant usage on schema public, app to crossbleed_app;
grant select, insert, update, delete on "user", session, account, verification, passkey, "rateLimit" to crossbleed_app;
grant select, insert, update, delete on member, invite, project, run, opening, access_line to crossbleed_app;
grant select, update on org to crossbleed_app;
grant select, insert on evidence, audit_log to crossbleed_app;
grant usage on all sequences in schema public to crossbleed_app;
revoke all on all functions in schema app from public;
grant execute on all functions in schema app to crossbleed_app;
