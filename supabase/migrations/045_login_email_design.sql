-- =====================================================================
-- 045: a designed login email. Run after 044. Safe to re-run.
--
-- The email with someone's login details is now sent as a formatted
-- (HTML) email as well as plain text: the Pratyagra header, the login
-- name and starting password in a box, a button to open the portal and
-- the steps they will be taken through. People who teach are also told
-- they will be asked to read and sign the volunteer agreement.
-- The portal address is shown without "https://".
--
-- The email script has to pass the formatted version on (htmlBody); an
-- older copy of the script still sends the plain text, so nothing breaks.
-- =====================================================================

alter table public.email_outbox add column if not exists html text;

-- the email script now also receives the formatted version
do $$
declare d text;
begin
  d := pg_get_functiondef((select p.oid from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'mail_run'));
  if position('body text, html text' in d) > 0 then return; end if;
  if position('RETURNS TABLE(id uuid, to_email text, subject text, body text)' in d) = 0 or position('returning o.id, o.to_email, o.subject, o.body;' in d) = 0 then
    raise exception 'The email pick-up function is not in the expected shape.';
  end if;
  d := replace(d, 'RETURNS TABLE(id uuid, to_email text, subject text, body text)', 'RETURNS TABLE(id uuid, to_email text, subject text, body text, html text)');
  d := replace(d, 'returning o.id, o.to_email, o.subject, o.body;', 'returning o.id, o.to_email, o.subject, o.body, o.html;');
  drop function public.mail_run(text);
  execute d;
end $$;
revoke all on function public.mail_run(text) from public;
grant execute on function public.mail_run(text) to anon, authenticated;

create or replace function app.html_esc(t text) returns text language sql immutable set search_path = '' as $$
  select replace(replace(replace(replace(coalesce(t, ''), '&', '&amp;'), '<', '&lt;'), '>', '&gt;'), '"', '&quot;')
$$;

-- The plain text of the login email.
create or replace function app.login_email_text(p_name text, p_url text, p_login text, p_password text, p_reset boolean, p_agreement boolean)
returns text language sql immutable set search_path = '' as $$
  select 'Hello ' || coalesce(nullif(trim(p_name), ''), 'there') || E',\n\n'
      || case when p_reset then 'Your password for the Pratyagra operations portal has been reset.'
              else 'A login for the Pratyagra operations portal has been created for you.' end || E'\n\n'
      || 'Portal: ' || regexp_replace(p_url, '^https?://', '') || E'\n'
      || 'Login name: ' || p_login || E'\n'
      || 'Starting password: ' || p_password || E'\n\n'
      || E'When you sign in:\n'
      || E'1. The portal asks you to set a password of your own. Nothing else opens until you do.\n'
      || case when p_agreement then E'2. The portal asks you to read and sign the volunteer agreement.\n3. ' else '2. ' end
      || E'The portal opens.\n\n'
      || E'For any issues, write to management@pratyagra.org, or reach out to Parth Gupta or Nikita Saxena.\n\n'
      || 'Pratyagra Education Foundation'
$$;

-- The same email, formatted.
create or replace function app.login_email_html(p_name text, p_url text, p_login text, p_password text, p_reset boolean, p_agreement boolean)
returns text language sql immutable set search_path = '' as $$
  select
  '<div style="margin:0;padding:24px 12px;background:#f4f1f7;font-family:Arial,Helvetica,sans-serif;color:#1c1626;">'
  || '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:10px;overflow:hidden;border:1px solid #e4deec;">'
  || '<tr><td style="background:#4a2a63;padding:20px 28px;border-bottom:4px solid #f08a24;">'
  ||   '<div style="font-size:18px;font-weight:bold;color:#ffffff;">Pratyagra Education Foundation</div>'
  ||   '<div style="font-size:13px;color:#d9cbe6;padding-top:2px;">Operations Portal</div></td></tr>'
  || '<tr><td style="padding:26px 28px 8px;font-size:15px;line-height:1.55;">'
  ||   '<p style="margin:0 0 12px;">Hello ' || app.html_esc(coalesce(nullif(trim(p_name), ''), 'there')) || ',</p>'
  ||   '<p style="margin:0 0 18px;">' || case when p_reset then 'Your password for the Pratyagra operations portal has been reset.'
                                               else 'A login for the Pratyagra operations portal has been created for you.' end || '</p>'
  ||   '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f7f3fa;border:1px solid #e4deec;border-radius:8px;">'
  ||     '<tr><td style="padding:14px 18px 4px;font-size:12px;color:#6b6478;text-transform:uppercase;letter-spacing:.05em;">Login name</td></tr>'
  ||     '<tr><td style="padding:0 18px 10px;font-size:17px;font-family:Consolas,Menlo,monospace;color:#1c1626;">' || app.html_esc(p_login) || '</td></tr>'
  ||     '<tr><td style="padding:6px 18px 4px;font-size:12px;color:#6b6478;text-transform:uppercase;letter-spacing:.05em;border-top:1px solid #e4deec;">Starting password</td></tr>'
  ||     '<tr><td style="padding:0 18px 14px;font-size:17px;font-family:Consolas,Menlo,monospace;color:#1c1626;">' || app.html_esc(p_password) || '</td></tr>'
  ||   '</table>'
  ||   '<table role="presentation" cellpadding="0" cellspacing="0" style="margin:20px 0 6px;"><tr><td style="background:#5b3478;border-radius:6px;">'
  ||     '<a href="' || app.html_esc(p_url) || '" style="display:inline-block;padding:11px 22px;font-size:15px;font-weight:bold;color:#ffffff;text-decoration:none;">Open the portal</a></td></tr></table>'
  ||   '<p style="margin:0 0 18px;font-size:13px;color:#6b6478;">or go to <a href="' || app.html_esc(p_url) || '" style="color:#5b3478;">' || app.html_esc(regexp_replace(p_url, '^https?://', '')) || '</a></p>'
  ||   '<p style="margin:0 0 6px;font-weight:bold;">When you sign in</p>'
  ||   '<ol style="margin:0 0 18px;padding-left:20px;">'
  ||     '<li style="margin-bottom:4px;">The portal asks you to set a password of your own. Nothing else opens until you do.</li>'
  ||     case when p_agreement then '<li style="margin-bottom:4px;">The portal asks you to read and sign the volunteer agreement.</li>' else '' end
  ||     '<li>The portal opens.</li></ol>'
  || '</td></tr>'
  || '<tr><td style="padding:14px 28px 22px;font-size:12.5px;line-height:1.5;color:#6b6478;border-top:1px solid #eee9f3;">'
  ||   'For any issues, write to <a href="mailto:management@pratyagra.org" style="color:#5b3478;">management@pratyagra.org</a>, or reach out to Parth Gupta or Nikita Saxena.<br>Pratyagra Education Foundation</td></tr>'
  || '</table></div>'
$$;

create or replace function public.send_login_details(p_user uuid, p_password text, p_email text default null, p_reset boolean default false)
returns text language plpgsql security definer set search_path = '' as $$
declare
  t public.profiles;
  s public.mail_settings;
  v_email text := nullif(lower(trim(coalesce(p_email, ''))), '');
  v_hash text;
  addr text;
  v_login text;
  v_agree boolean;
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
  v_login := replace(t.email, '@portal.pratyagra.org', '');
  v_agree := t.role = 'volunteer' or t.volunteer_id is not null;   -- the people the portal asks to sign the agreement
  -- an earlier, unsent copy would carry an old password
  delete from public.email_outbox where profile_id = p_user and kind = 'login' and status = 'pending';
  insert into public.email_outbox (profile_id, to_email, subject, body, html, kind)
  values (p_user, addr, case when p_reset then 'Pratyagra portal: your new password' else 'Pratyagra portal: your login' end,
          app.login_email_text(t.full_name, s.portal_url, v_login, p_password, p_reset, v_agree),
          app.login_email_html(t.full_name, s.portal_url, v_login, p_password, p_reset, v_agree), 'login');
  return 'queued:' || addr;
end $$;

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
         body = case when kind = 'login' then '(login details: removed after sending)' else body end,
         html = case when kind = 'login' then null else html end
   where id = any (p_ids) and status = 'sending';
  get diagnostics n = row_count;
  return n;
end $$;
