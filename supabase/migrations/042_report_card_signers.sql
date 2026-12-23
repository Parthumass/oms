-- =====================================================================
-- 042: who signs a report card. Run after 041. Safe to re-run.
--
-- A report card is signed by the centre lead, the CPO and the CEO.
-- This gives the page their names so they can be printed under the
-- signature lines. The CPO and CEO are the active logins whose Title
-- (Admin > Logins) is CPO or CEO; the centre leads are the active leads
-- of that centre. Only names are returned.
-- =====================================================================

create or replace function public.report_card_signers(p_centre uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select case when app.my_role() is null then '{}'::jsonb else jsonb_build_object(
    'lead', (select coalesce(jsonb_agg(p.full_name order by p.full_name), '[]'::jsonb) from public.profiles p
              where p.full_name is not null and app.leads_centre(p.id, p_centre)),
    'cpo',  (select coalesce(jsonb_agg(p.full_name order by p.full_name), '[]'::jsonb) from public.profiles p
              where p.active and p.full_name is not null and lower(trim(p.title)) in ('cpo', 'chief program officer', 'chief programme officer', 'chief programs officer')),
    'ceo',  (select coalesce(jsonb_agg(p.full_name order by p.full_name), '[]'::jsonb) from public.profiles p
              where p.active and p.full_name is not null and lower(trim(p.title)) in ('ceo', 'chief executive officer'))) end
$$;
revoke all on function public.report_card_signers(uuid) from public, anon;
grant execute on function public.report_card_signers(uuid) to authenticated;
