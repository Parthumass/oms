-- =====================================================================
-- 043: reports for partners are signed by the COO and the CEO.
-- Run after 042. Safe to re-run.
--
-- The signer lookup now also returns the COO (the active login whose
-- Title is COO), and can be asked without a centre, in which case no
-- centre lead is returned. Only names are returned.
-- =====================================================================

create or replace function public.report_card_signers(p_centre uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select case when app.my_role() is null then '{}'::jsonb else jsonb_build_object(
    'lead', (select coalesce(jsonb_agg(p.full_name order by p.full_name), '[]'::jsonb) from public.profiles p
              where p.full_name is not null and app.leads_centre(p.id, p_centre)),
    'cpo',  (select coalesce(jsonb_agg(p.full_name order by p.full_name), '[]'::jsonb) from public.profiles p
              where p.active and p.full_name is not null and lower(trim(p.title)) in ('cpo', 'chief program officer', 'chief programme officer', 'chief programs officer')),
    'coo',  (select coalesce(jsonb_agg(p.full_name order by p.full_name), '[]'::jsonb) from public.profiles p
              where p.active and p.full_name is not null and lower(trim(p.title)) in ('coo', 'chief operating officer', 'chief operations officer')),
    'ceo',  (select coalesce(jsonb_agg(p.full_name order by p.full_name), '[]'::jsonb) from public.profiles p
              where p.active and p.full_name is not null and lower(trim(p.title)) in ('ceo', 'chief executive officer'))) end
$$;
revoke all on function public.report_card_signers(uuid) from public, anon;
grant execute on function public.report_card_signers(uuid) to authenticated;
