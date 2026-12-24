-- =====================================================================
-- 044: email a new login its details. Run after 043. Safe to re-run.
--
-- When someone creates a login or resets a password, the portal can
-- email the login name and the starting password to that person. The
-- email goes out with the next run of the email script, like every
-- other portal email, and only while emails are switched on in Setup.
--
-- The password in that email is a starting password: the portal makes
-- the person set their own at first sign-in. Once the email has been
-- sent, its text is removed from the outbox so the password is not kept.
-- =====================================================================

-- Queue the email. p_email, when given, is saved as the person's email address first.
-- Returns 'queued:<address>', 'no_email' (no address known, or they switched emails off) or 'off' (emails are switched off).
create or replace function public.send_login_details(p_user uuid, p_password text, p_email text default null, p_reset boolean default false)
returns text language plpgsql security definer set search_path = '' as $$
declare
  t public.profiles;
  s public.mail_settings;
  v_email text := nullif(lower(trim(coalesce(p_email, ''))), '');
  v_hash text;
  addr text;
begin
  select * into t from public.profiles where id = p_user;
  if not found or t.role is null or not app.can_manage_login(t.role, t.volunteer_id) then
    raise exception 'You are not allowed to send that login''s details.';
  end if;
  if v_email is not null then
    if v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then raise exception 'That email address does not look right.'; end if;
    update public.profiles set contact_email = v_email where id = p_user;
  end if;
  -- only ever send the password the login really has now
  select u.encrypted_password into v_hash from auth.users u where u.id = p_user;
  if v_hash is null or v_hash <> extensions.crypt(coalesce(p_password, ''), v_hash) then
    raise exception 'That is not this login''s current password, so nothing was sent.';
  end if;
  select * into s from public.mail_settings;
  if not s.enabled then return 'off'; end if;
  addr := app.mail_address(p_user);
  if addr is null then return 'no_email'; end if;
  -- an earlier, unsent copy would carry an old password
  delete from public.email_outbox where profile_id = p_user and kind = 'login' and status = 'pending';
  insert into public.email_outbox (profile_id, to_email, subject, body, kind)
  values (p_user, addr, case when p_reset then 'Pratyagra portal: your new password' else 'Pratyagra portal: your login' end,
          'Hello ' || coalesce(nullif(trim(t.full_name), ''), 'there') || E',\n\n'
          || case when p_reset then 'Your password for the Pratyagra operations portal has been reset.'
                  else 'A login for the Pratyagra operations portal has been created for you.' end || E'\n\n'
          || 'Portal: ' || s.portal_url || E'\n'
          || 'Login name: ' || replace(t.email, '@portal.pratyagra.org', '') || E'\n'
          || 'Starting password: ' || p_password || E'\n\n'
          || 'The first time you sign in, the portal asks you to set a password of your own. Nothing else opens until you do, so please sign in soon.' || E'\n\n'
          || 'If you were not expecting this email, reply to it and let us know.' || E'\n\n'
          || 'Pratyagra Education Foundation', 'login');
  return 'queued:' || addr;
end $$;
revoke all on function public.send_login_details(uuid, text, text, boolean) from public, anon;
grant execute on function public.send_login_details(uuid, text, text, boolean) to authenticated;

-- Once sent, a login email's text is removed from the outbox.
create or replace function public.mail_done(p_secret text, p_ids uuid[]) returns integer
language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  if p_secret is null or p_secret <> (select m.secret from app.mail_secret m) then
    raise exception 'Not allowed.';
  end if;
  update public.email_outbox
     set status = 'sent', sent_at = now(),
         body = case when kind = 'login' then '(login details: removed after sending)' else body end
   where id = any (p_ids) and status = 'sending';
  get diagnostics n = row_count;
  return n;
end $$;
