-- =====================================================================
-- 038: a password set by someone else has to be changed at first sign-in.
-- Run after 037. Safe to re-run.
--
-- New logins get a starting password (the portal suggests the same one
-- for everyone) and so does a password reset. Because that password is
-- known to other people, the login can do nothing in the portal until
-- its owner has set a password of their own:
--   * every API request from such a login is refused, except reading its
--     own profile and setting the new password, and
--   * the login counts as having no role, as a second line of defence.
-- Logins that already exist are not affected.
-- =====================================================================

alter table public.profiles add column if not exists must_change_password boolean not null default false;

-- The role of the signed-in person. None while their own password still has to be set.
create or replace function app.my_role() returns public.app_role
language sql stable security definer set search_path = '' as $$
  select p.role from public.profiles p
   where p.id = (select auth.uid()) and p.active
     and not exists (select 1 from public.profiles r where r.id = app.real_uid() and r.must_change_password)
$$;

-- Create a login: the first password is a starting password.
create or replace function public.create_login(
  p_login text, p_password text, p_full_name text, p_role public.app_role,
  p_centre uuid default null, p_volunteer uuid default null, p_partner uuid default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare res jsonb;
begin
  if not app.can_manage_login(p_role, p_volunteer) then
    raise exception 'You are not allowed to create that kind of login.';
  end if;
  res := app.insert_login(p_login, p_password, p_full_name, p_role, p_centre, p_volunteer, p_partner);
  update public.profiles set must_change_password = true where id = (res ->> 'id')::uuid;
  return res;
end $$;

-- Reset someone's password: again a starting password.
create or replace function public.reset_login_password(p_user uuid, p_password text) returns void
language plpgsql security definer set search_path = '' as $$
declare t public.profiles;
begin
  select * into t from public.profiles where id = p_user;
  if not found or t.role is null or not app.can_manage_login(t.role, t.volunteer_id) then
    raise exception 'You are not allowed to reset that password.';
  end if;
  if length(coalesce(p_password, '')) < 8 then
    raise exception 'The password must be at least 8 characters.';
  end if;
  update auth.users set encrypted_password = extensions.crypt(p_password, extensions.gen_salt('bf', 10)), updated_at = now()
   where id = p_user;
  -- resetting your own password is you choosing it
  update public.profiles set must_change_password = (p_user <> (select auth.uid())) where id = p_user;
end $$;

-- Set your own password. This is what lets a new login in.
create or replace function public.change_my_password(p_password text) returns void
language plpgsql security definer set search_path = '' as $$
declare v_me uuid := (select auth.uid()); v_old text;
begin
  if v_me is null then raise exception 'Sign in first.'; end if;
  if length(coalesce(p_password, '')) < 8 then raise exception 'The password must be at least 8 characters.'; end if;
  if lower(p_password) in ('pef@1234', 'pef12345', 'password', '12345678') then
    raise exception 'Choose a password of your own, not the starting password.';
  end if;
  select u.encrypted_password into v_old from auth.users u where u.id = v_me;
  if not found then raise exception 'Sign in first.'; end if;
  if v_old is not null and v_old = extensions.crypt(p_password, v_old) then
    raise exception 'That is the password you have now. Choose a new one.';
  end if;
  update auth.users set encrypted_password = extensions.crypt(p_password, extensions.gen_salt('bf', 10)), updated_at = now() where id = v_me;
  update public.profiles set must_change_password = false where id = v_me;
end $$;
revoke all on function public.change_my_password(text) from public, anon;
grant execute on function public.change_my_password(text) to authenticated;

-- Runs at the start of every API request.
--  1. A login that still has to set its own password may only read its own
--     profile and set the password. Everything else is refused.
--  2. If the signed-in person has "view as" switched on, the request is
--     answered as the chosen person and made read-only.
-- Apart from the refusal in 1, it must never stop a request, so any problem is ignored.
create or replace function public.portal_pre_request() returns void
language plpgsql security definer set search_path = '' as $$
declare
  claims text;
  sub text;
  t uuid;
  swapped text;
  path text;
  must boolean := false;
begin
  begin
    claims := nullif(current_setting('request.jwt.claims', true), '');
    sub := nullif(current_setting('request.jwt.claim.sub', true), '');
    if sub is null and claims is not null then sub := claims::jsonb ->> 'sub'; end if;
    if sub is null then return; end if;
    path := coalesce(current_setting('request.path', true), '');
    select p.must_change_password into must from public.profiles p where p.id = sub::uuid;
  exception when others then
    return;
  end;
  if coalesce(must, false) and path not in ('/rpc/change_my_password', '/rpc/view_as_status', '/profiles') then
    raise exception 'Set your own password first.' using errcode = '42501';
  end if;
  begin
    select v.target into t from app.view_as v where v.user_id = sub::uuid and v.expires_at > now();
    if t is null then return; end if;
    -- switching it on or off is always done as yourself
    if path in ('/rpc/view_as_start', '/rpc/view_as_stop') then return; end if;
    swapped := (coalesce(claims, '{}')::jsonb || jsonb_build_object('sub', t::text))::text;
  exception when others then
    return;
  end;
  -- Outside the block above on purpose: read-only set inside it would end with it.
  perform set_config('transaction_read_only', 'on', true);
  perform set_config('app.real_user', sub, true);
  perform set_config('request.jwt.claim.sub', t::text, true);
  perform set_config('request.jwt.claims', swapped, true);
end $$;
