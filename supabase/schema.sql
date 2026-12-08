-- =============================================================================================
-- Restaurant Ledger - CLEAN INSTALL (reset + schema v3 in one file)
-- Run ONCE in: Supabase Dashboard -> SQL Editor -> New query -> paste all -> Run.
-- WARNING: this deletes the old cloud tables (ledgers, members, snapshots). Your data stays on
-- your devices and re-uploads when you sign in again. Download an encrypted backup first if unsure.
-- =============================================================================================

-- A. Remove old/mismatched tables so they are recreated with the correct columns.
drop table if exists public.invite_attempts cascade;
drop table if exists public.ledger_events cascade;
drop table if exists public.vault_snapshots cascade;
drop table if exists public.ledger_members cascade;
drop table if exists public.ledgers cascade;

-- B. Make sure signed-in users can use the public schema.
grant usage on schema public to anon, authenticated;

-- C. Schema v3 (unchanged below).
-- Restaurant Ledger — hardened Supabase schema (v3)
-- Safe to run on a NEW project or on an EXISTING one (idempotent).
-- Run in: Supabase Dashboard -> SQL Editor.
--
-- What changed vs v2 (security hardening):
--  * Only the ENCRYPTED vault snapshot is stored. The old plain-text copies of transactions,
--    accounts, audit logs, budgets, etc. are dropped (the encrypted snapshot is the source of truth).
--  * Roles are enforced in the database: owner / partner (read+write) / accountant (read-only).
--  * Invite codes are 64-bit random, generated on the server, stored hashed, expire in 24h,
--    work once, and wrong guesses are rate limited.
--  * Snapshot writes go through one atomic function (no lost updates, size/format checked).
--  * Owners can remove members, delete a workspace's cloud data, and delete their cloud account.
--  * Security events (invites, joins, removals, role changes, deletes) are recorded for owners.

-- ---------------------------------------------------------------------------------------------
-- 0. Legacy cleanup (v2 -> v3). Harmless on a fresh project.
-- ---------------------------------------------------------------------------------------------
-- These tables held PLAIN-TEXT copies of your finances. They are removed on purpose.
create extension if not exists pgcrypto with schema extensions;

drop table if exists public.audit_logs cascade;
drop table if exists public.transactions cascade;
drop table if exists public.accounts cascade;
drop table if exists public.budgets cascade;
drop table if exists public.reconciliations cascade;
drop table if exists public.custom_categories cascade;
drop table if exists public.ledger_owners cascade;
drop function if exists public.prevent_audit_mutation() cascade;

-- (old creator trigger is removed automatically when the old ledgers table is dropped above)
drop function if exists public.register_ledger_creator() cascade;

-- Receipts live inside the encrypted vault; the storage bucket is unused.
drop policy if exists "receipts_auth_rw" on storage.objects;

-- ---------------------------------------------------------------------------------------------
-- 1. Tables
-- ---------------------------------------------------------------------------------------------
create table if not exists public.ledgers (
  id text primary key,
  name text not null default 'Restaurant Ledger',
  owner_auth_id uuid references auth.users(id) on delete set null,
  invite_hash text,
  invite_expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Upgrade an existing v2 ledgers table.
alter table public.ledgers add column if not exists invite_hash text;
alter table public.ledgers add column if not exists invite_expires_at timestamptz;
alter table public.ledgers drop column if exists invite_code;   -- old weak, plain-text codes
alter table public.ledgers drop column if exists seq;
alter table public.ledgers drop column if exists aid;
alter table public.ledgers drop column if exists version;

alter table public.ledgers drop constraint if exists ledgers_id_format;
alter table public.ledgers add constraint ledgers_id_format check (id ~ '^L-[A-Za-z0-9-]{8,40}$') not valid;
alter table public.ledgers drop constraint if exists ledgers_name_len;
alter table public.ledgers add constraint ledgers_name_len check (char_length(name) between 1 and 60) not valid;

create table if not exists public.ledger_members (
  ledger_id text not null references public.ledgers(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  email text not null default '',
  role text not null default 'partner' check (role in ('owner', 'partner', 'accountant')),
  joined_at timestamptz not null default now(),
  primary key (ledger_id, user_id)
);
create index if not exists idx_ledger_members_user on public.ledger_members (user_id);

create table if not exists public.vault_snapshots (
  ledger_id text primary key references public.ledgers(id) on delete cascade,
  version integer not null default 2,
  revision bigint not null default 1,
  envelope jsonb not null,
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now()
);

-- Failed invite-code guesses (rate limiting). Not readable by clients.
create table if not exists public.invite_attempts (
  user_id uuid not null references auth.users(id) on delete cascade,
  ts timestamptz not null default now()
);
create index if not exists idx_invite_attempts_user_ts on public.invite_attempts (user_id, ts);

-- Security event log (no secrets, no financial data).
create table if not exists public.ledger_events (
  id bigint generated always as identity primary key,
  ledger_id text not null references public.ledgers(id) on delete cascade,
  user_id uuid,
  event text not null,
  detail text not null default '',
  ts timestamptz not null default now()
);
create index if not exists idx_ledger_events_ledger_ts on public.ledger_events (ledger_id, ts desc);

-- Backfill: make sure every ledger's creator is an owner member (v2 upgrade).
insert into public.ledger_members (ledger_id, user_id, role)
select id, owner_auth_id, 'owner' from public.ledgers where owner_auth_id is not null
on conflict (ledger_id, user_id) do nothing;

-- ---------------------------------------------------------------------------------------------
-- 2. Row-Level Security: reads only. ALL writes go through the functions below.
-- ---------------------------------------------------------------------------------------------
alter table public.ledgers enable row level security;
alter table public.ledger_members enable row level security;
alter table public.vault_snapshots enable row level security;
alter table public.invite_attempts enable row level security;
alter table public.ledger_events enable row level security;

-- Remove every old policy on these tables so nothing permissive survives.
do $$
declare p record;
begin
  for p in
    select policyname, tablename from pg_policies
    where schemaname = 'public'
      and tablename in ('ledgers','ledger_members','vault_snapshots','invite_attempts','ledger_events')
  loop
    execute format('drop policy if exists %I on public.%I', p.policyname, p.tablename);
  end loop;
end $$;

create or replace function public.is_ledger_member(target_ledger_id text)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.ledger_members m
    where m.ledger_id = target_ledger_id and m.user_id = auth.uid()
  );
$$;

create or replace function public.ledger_role(target_ledger_id text)
returns text
language sql stable security definer set search_path = public
as $$
  select m.role from public.ledger_members m
  where m.ledger_id = target_ledger_id and m.user_id = auth.uid();
$$;

create policy "ledgers_member_select" on public.ledgers
  for select to authenticated using (public.is_ledger_member(id));

create policy "ledger_members_select" on public.ledger_members
  for select to authenticated using (public.is_ledger_member(ledger_id));

create policy "vault_snapshots_member_select" on public.vault_snapshots
  for select to authenticated using (public.is_ledger_member(ledger_id));

create policy "ledger_events_owner_select" on public.ledger_events
  for select to authenticated using (public.ledger_role(ledger_id) = 'owner');

-- Table privileges: signed-out visitors get nothing; signed-in users may only READ (and never see invite_hash).
revoke all on public.ledgers, public.ledger_members, public.vault_snapshots,
              public.invite_attempts, public.ledger_events from anon, authenticated;
grant select (id, name, owner_auth_id, created_at, updated_at) on public.ledgers to authenticated;
grant select on public.ledger_members to authenticated;
grant select on public.vault_snapshots to authenticated;
grant select on public.ledger_events to authenticated;

-- ---------------------------------------------------------------------------------------------
-- 3. Write functions (the only way to change data)
-- ---------------------------------------------------------------------------------------------
create or replace function public._log_event(p_ledger text, p_event text, p_detail text default '')
returns void
language sql security definer set search_path = public
as $$
  insert into public.ledger_events (ledger_id, user_id, event, detail)
  values (p_ledger, auth.uid(), p_event, left(p_detail, 200));
$$;

-- Atomic save of the ENCRYPTED snapshot. p_expected_revision = 0 creates a new workspace.
create or replace function public.push_vault_snapshot(
  p_ledger_id text,
  p_name text,
  p_expected_revision bigint,
  p_envelope jsonb
) returns bigint
language plpgsql security definer set search_path = public
as $$
declare
  v_role text;
  v_rev bigint;
  v_next bigint;
begin
  if auth.uid() is null then raise exception 'auth_required'; end if;
  if p_ledger_id is null or p_ledger_id !~ '^L-[A-Za-z0-9-]{8,40}$' then raise exception 'bad_request'; end if;
  if p_envelope is null
     or jsonb_typeof(p_envelope) is distinct from 'object'
     or (p_envelope->>'v') is distinct from '2'
     or jsonb_typeof(p_envelope->'owners') is distinct from 'array'
     or jsonb_typeof(p_envelope->'data') is distinct from 'object'
     or octet_length(p_envelope::text) > 4000000 then
    raise exception 'bad_request';
  end if;

  v_role := public.ledger_role(p_ledger_id);

  if v_role is null then
    -- Only a brand-new workspace (expected revision 0) may be created.
    if p_expected_revision <> 0 then raise exception 'forbidden'; end if;
    begin
      insert into public.ledgers (id, name, owner_auth_id)
      values (p_ledger_id, left(coalesce(nullif(trim(p_name), ''), 'Restaurant Ledger'), 60), auth.uid());
    exception when unique_violation then
      raise exception 'forbidden';   -- id belongs to someone else; do not reveal that
    end;
    insert into public.ledger_members (ledger_id, user_id, email, role)
    values (p_ledger_id, auth.uid(), coalesce(auth.jwt() ->> 'email', ''), 'owner');
    insert into public.vault_snapshots (ledger_id, version, revision, envelope, updated_by)
    values (p_ledger_id, 2, 1, p_envelope, auth.uid());
    perform public._log_event(p_ledger_id, 'workspace_created');
    return 1;
  end if;

  if v_role not in ('owner', 'partner') then raise exception 'forbidden'; end if;

  select revision into v_rev from public.vault_snapshots where ledger_id = p_ledger_id for update;
  if v_rev is null then
    v_rev := 0;
  end if;
  if v_rev <> p_expected_revision then raise exception 'revision_conflict'; end if;

  v_next := v_rev + 1;
  insert into public.vault_snapshots (ledger_id, version, revision, envelope, updated_by, updated_at)
  values (p_ledger_id, 2, v_next, p_envelope, auth.uid(), now())
  on conflict (ledger_id) do update
    set revision = excluded.revision, envelope = excluded.envelope,
        updated_by = excluded.updated_by, updated_at = excluded.updated_at;
  update public.ledgers set updated_at = now() where id = p_ledger_id;
  return v_next;
end;
$$;

-- Owner only: create a one-time invite code (valid 24h). Only a hash is stored.
create or replace function public.create_invite(p_ledger_id text)
returns text
language plpgsql security definer set search_path = public
as $$
declare
  v_code text;
  v_raw text;
begin
  if auth.uid() is null then raise exception 'auth_required'; end if;
  if public.ledger_role(p_ledger_id) is distinct from 'owner' then raise exception 'forbidden'; end if;

  v_raw := upper(encode(extensions.gen_random_bytes(8), 'hex'));          -- 64 bits of randomness
  v_code := 'REST-' || substr(v_raw,1,4) || '-' || substr(v_raw,5,4) || '-' || substr(v_raw,9,4) || '-' || substr(v_raw,13,4);

  update public.ledgers
     set invite_hash = encode(sha256(convert_to('REST' || v_raw, 'utf8')), 'hex'),
         invite_expires_at = now() + interval '24 hours',
         updated_at = now()
   where id = p_ledger_id;
  perform public._log_event(p_ledger_id, 'invite_created');
  return v_code;
end;
$$;

-- Any signed-in user: join with a code. Wrong guesses are limited to 5 per 15 minutes per account.
create or replace function public.join_ledger_by_invite(code text)
returns text
language plpgsql security definer set search_path = public
as $$
declare
  v_norm text;
  v_hash text;
  v_ledger text;
  v_fails int;
  v_members int;
begin
  if auth.uid() is null then raise exception 'auth_required'; end if;

  delete from public.invite_attempts where ts < now() - interval '1 day';
  select count(*) into v_fails from public.invite_attempts
   where user_id = auth.uid() and ts > now() - interval '15 minutes';
  if v_fails >= 5 then raise exception 'too_many_attempts'; end if;

  v_norm := upper(regexp_replace(coalesce(code, ''), '[^A-Za-z0-9]', '', 'g'));
  if char_length(v_norm) <> 20 or left(v_norm, 4) <> 'REST' then
    insert into public.invite_attempts (user_id) values (auth.uid());
    return null;
  end if;
  v_hash := encode(sha256(convert_to(v_norm, 'utf8')), 'hex');

  select id into v_ledger from public.ledgers
   where invite_hash = v_hash and invite_expires_at > now();

  if v_ledger is null then
    insert into public.invite_attempts (user_id) values (auth.uid());
    return null;                       -- no exception, so the failed attempt is kept
  end if;

  select count(*) into v_members from public.ledger_members where ledger_id = v_ledger;
  if v_members >= 5 then return null; end if;

  insert into public.ledger_members (ledger_id, user_id, email, role)
  values (v_ledger, auth.uid(), coalesce(auth.jwt() ->> 'email', ''), 'partner')
  on conflict (ledger_id, user_id) do nothing;

  -- one-time use
  update public.ledgers set invite_hash = null, invite_expires_at = null where id = v_ledger;
  delete from public.invite_attempts where user_id = auth.uid();
  perform public._log_event(v_ledger, 'member_joined');
  return v_ledger;
end;
$$;

create or replace function public.remove_ledger_member(p_ledger_id text, p_user_id uuid)
returns void
language plpgsql security definer set search_path = public
as $$
declare v_target text;
begin
  if auth.uid() is null then raise exception 'auth_required'; end if;
  if public.ledger_role(p_ledger_id) is distinct from 'owner' then raise exception 'forbidden'; end if;
  select role into v_target from public.ledger_members where ledger_id = p_ledger_id and user_id = p_user_id;
  if v_target is null then return; end if;
  if v_target = 'owner' then raise exception 'cannot_remove_owner'; end if;
  delete from public.ledger_members where ledger_id = p_ledger_id and user_id = p_user_id;
  perform public._log_event(p_ledger_id, 'member_removed');
end;
$$;

-- Any member may leave a workspace (owners must delete it instead).
create or replace function public.leave_ledger(p_ledger_id text)
returns void
language plpgsql security definer set search_path = public
as $$
begin
  if auth.uid() is null then raise exception 'auth_required'; end if;
  if public.ledger_role(p_ledger_id) = 'owner' then raise exception 'owner_cannot_leave'; end if;
  delete from public.ledger_members where ledger_id = p_ledger_id and user_id = auth.uid();
  perform public._log_event(p_ledger_id, 'member_left');
end;
$$;

create or replace function public.set_member_role(p_ledger_id text, p_user_id uuid, p_role text)
returns void
language plpgsql security definer set search_path = public
as $$
begin
  if auth.uid() is null then raise exception 'auth_required'; end if;
  if p_role not in ('partner', 'accountant') then raise exception 'bad_request'; end if;
  if public.ledger_role(p_ledger_id) is distinct from 'owner' then raise exception 'forbidden'; end if;
  update public.ledger_members set role = p_role
   where ledger_id = p_ledger_id and user_id = p_user_id and role <> 'owner';
  perform public._log_event(p_ledger_id, 'role_changed', p_role);
end;
$$;

create or replace function public.rename_ledger(p_ledger_id text, p_name text)
returns void
language plpgsql security definer set search_path = public
as $$
begin
  if auth.uid() is null then raise exception 'auth_required'; end if;
  if public.ledger_role(p_ledger_id) is distinct from 'owner' then raise exception 'forbidden'; end if;
  if p_name is null or char_length(trim(p_name)) not between 1 and 60 then raise exception 'bad_request'; end if;
  update public.ledgers set name = trim(p_name), updated_at = now() where id = p_ledger_id;
end;
$$;

-- Owner only: permanently delete this workspace's cloud data (snapshot, members, events).
create or replace function public.delete_ledger(p_ledger_id text)
returns void
language plpgsql security definer set search_path = public
as $$
begin
  if auth.uid() is null then raise exception 'auth_required'; end if;
  if public.ledger_role(p_ledger_id) is distinct from 'owner' then raise exception 'forbidden'; end if;
  delete from public.ledgers where id = p_ledger_id;
end;
$$;

-- Permanently delete the signed-in user's cloud account and every workspace they own.
create or replace function public.delete_my_account()
returns void
language plpgsql security definer set search_path = public
as $$
begin
  if auth.uid() is null then raise exception 'auth_required'; end if;
  delete from public.ledgers l
   where l.id in (select ledger_id from public.ledger_members where user_id = auth.uid() and role = 'owner');
  delete from auth.users where id = auth.uid();
end;
$$;

-- Functions: signed-in users only (never anonymous visitors).
revoke all on function public.is_ledger_member(text), public.ledger_role(text), public._log_event(text, text, text),
  public.push_vault_snapshot(text, text, bigint, jsonb), public.create_invite(text),
  public.join_ledger_by_invite(text), public.remove_ledger_member(text, uuid), public.leave_ledger(text),
  public.set_member_role(text, uuid, text), public.rename_ledger(text, text), public.delete_ledger(text),
  public.delete_my_account()
  from public, anon, authenticated;

grant execute on function
  public.is_ledger_member(text), public.ledger_role(text),
  public.push_vault_snapshot(text, text, bigint, jsonb), public.create_invite(text),
  public.join_ledger_by_invite(text), public.remove_ledger_member(text, uuid), public.leave_ledger(text),
  public.set_member_role(text, uuid, text), public.rename_ledger(text, text), public.delete_ledger(text),
  public.delete_my_account()
  to authenticated;
