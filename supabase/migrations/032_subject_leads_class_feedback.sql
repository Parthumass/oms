-- =====================================================================
-- 032: curriculum teams and class feedback. Run after 031. Safe to re-run.
--
-- The team that looks after a subject on the Resources page (for example
-- the English curriculum team) can now also set up class feedback for
-- the teachers of that subject: observe the class themselves or ask
-- someone else to, see the result, and share it with the teacher.
--
-- "Teachers of that subject" are the volunteers who teach an active
-- class whose Subject is that subject (the class's main volunteer or one
-- of its other teachers). Nobody sets up feedback about themselves.
-- The admin team, the board and centre leads keep what they had.
-- =====================================================================

-- Does the signed-in person lead a subject that this volunteer teaches?
create or replace function app.subject_leads_volunteer(p_volunteer uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select app.my_role() is not null
     and p_volunteer is distinct from app.my_volunteer()
     and exists (
       select 1
         from public.resource_subjects s
         join public.classes c on lower(trim(c.subject)) = lower(trim(s.name))
        where s.team_id is not null and app.in_team(s.team_id) and c.active
          and (c.volunteer_id = p_volunteer
               or exists (select 1 from public.class_teachers t where t.class_id = c.id and t.volunteer_id = p_volunteer)))
$$;

-- Does the signed-in person lead any subject at all?
create or replace function app.is_subject_lead() returns boolean
language sql stable security definer set search_path = '' as $$
  select app.my_role() is not null
     and exists (select 1 from public.resource_subjects s where s.team_id is not null and app.in_team(s.team_id))
$$;

create or replace function app.manages_observation_of(p_volunteer uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select app.is_staff() or app.is_lead_of(app.volunteer_centre(p_volunteer)) or app.subject_leads_volunteer(p_volunteer)
$$;

-- The teachers a subject lead can set up class feedback for, with the classes that put them on the list.
create or replace function public.subject_lead_volunteers()
returns table (id uuid, full_name text, code text, classes text[])
language sql stable security definer set search_path = '' as $$
  select v.id, v.full_name, v.code,
         (select array_agg(distinct c.name order by c.name)
            from public.resource_subjects s
            join public.classes c on lower(trim(c.subject)) = lower(trim(s.name))
           where s.team_id is not null and app.in_team(s.team_id) and c.active
             and (c.volunteer_id = v.id
                  or exists (select 1 from public.class_teachers t where t.class_id = c.id and t.volunteer_id = v.id)))
    from public.volunteers v
   where v.status <> 'Inactive' and app.subject_leads_volunteer(v.id)
   order by v.full_name
$$;

-- Who can be asked to observe: now also offered to subject leads.
create or replace function public.observer_choices()
returns table (id uuid, full_name text, code text, role text, centre text, volunteer_id uuid)
language sql stable security definer set search_path = '' as $$
  select p.id, coalesce(nullif(trim(p.full_name), ''), split_part(p.email, '@', 1)), p.code, p.role::text,
         (select c.name from public.centres c where c.id = coalesce(p.centre_id, v.centre_id)), p.volunteer_id
    from public.profiles p left join public.volunteers v on v.id = p.volunteer_id
   where p.active and p.role is not null and p.role <> 'partner'
     and (app.my_role() in ('admin','board','centre_lead') or app.is_subject_lead())
   order by 2
$$;

revoke all on function public.subject_lead_volunteers() from public, anon;
grant execute on function public.subject_lead_volunteers() to authenticated;
grant execute on function app.subject_leads_volunteer(uuid), app.is_subject_lead() to authenticated;
