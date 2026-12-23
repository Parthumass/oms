-- =====================================================================
-- 039: two changes to who sees what. Run after 038. Safe to re-run.
--
-- 1. A centre lead can lead more than one centre. The centre on the
--    login stays as the main one; profile_centres holds the others.
--    Everything a lead may do for "their centre" now holds for each.
--
-- 2. The team that looks after a subject (for example the English
--    curriculum team) can see, but not change, the classes of that
--    subject at every centre: the class, its students (name, class,
--    section; never family or contact details), attendance and
--    assessments. A class belongs to a subject when its Subject field
--    is that subject's name.
-- =====================================================================

-- ---------------------------------------------------------------- 1. more than one centre

create table if not exists public.profile_centres (
  profile_id uuid not null references public.profiles on delete cascade,
  centre_id  uuid not null references public.centres on delete cascade,
  primary key (profile_id, centre_id)
);
alter table public.profile_centres enable row level security;

drop policy if exists read on public.profile_centres;
create policy read on public.profile_centres for select to authenticated
  using (profile_id = (select auth.uid()) or (select app.is_staff()));
drop policy if exists write on public.profile_centres;
create policy write on public.profile_centres for all to authenticated
  using ((select app.is_admin())) with check ((select app.is_admin()));
revoke all on public.profile_centres from anon, authenticated;
grant select, insert, delete on public.profile_centres to authenticated;

-- Does this login lead this centre?
create or replace function app.leads_centre(p_profile uuid, p_centre uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select p_centre is not null and exists (
    select 1 from public.profiles p
     where p.id = p_profile and p.active and p.role = 'centre_lead'
       and (p.centre_id = p_centre
            or exists (select 1 from public.profile_centres x where x.profile_id = p.id and x.centre_id = p_centre)))
$$;

create or replace function app.is_lead_of(centre uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select app.my_role() = 'centre_lead' and app.leads_centre((select auth.uid()), centre)
$$;

create or replace function app.can_post_to(p_audience text, p_roles public.app_role[], p_centre uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select app.is_staff()
      or (app.my_role() = 'centre_lead'
          and (p_audience = 'people'
               or (p_audience = 'team' and app.is_lead_of(p_centre)
                   and p_roles <@ array['volunteer','centre_lead']::public.app_role[])))
$$;

-- Emails and approvals that go to "the centre's lead" now reach every lead of that centre.
do $$
declare d text; a text; n integer := 0;
begin
  -- the daily email
  d := pg_get_functiondef('app.build_digest(uuid, date)'::regprocedure);
  if position('app.leads_centre(p.id, c.centre_id)' in d) = 0 then
    a := 'c.centre_id = p.centre_id';
    if position(a in d) = 0 then raise exception 'The daily email function is not in the expected shape.'; end if;
    execute replace(d, a, 'app.leads_centre(p.id, c.centre_id)');
  end if;
  -- cover requests
  d := pg_get_functiondef('app.queue_cover_email()'::regprocedure);
  if position('app.leads_centre(p.id, c.centre_id)' in d) = 0 then
    a := 'p.role = ''centre_lead'' and p.centre_id = c.centre_id and p.active';
    if position(a in d) = 0 then raise exception 'The cover email function is not in the expected shape.'; end if;
    execute replace(d, a, 'app.leads_centre(p.id, c.centre_id)');
  end if;
  -- time off
  d := pg_get_functiondef('app.queue_time_off_email()'::regprocedure);
  if position('app.leads_centre(p.id, new.centre_id)' in d) = 0 then
    a := 'p.role = ''centre_lead'' and p.centre_id = new.centre_id and p.active';
    if position(a in d) = 0 then raise exception 'The time off email function is not in the expected shape (1).'; end if;
    d := replace(d, a, 'app.leads_centre(p.id, new.centre_id)');
    a := '(p.role = ''centre_lead'' and p.centre_id = new.centre_id)';
    if position(a in d) = 0 then raise exception 'The time off email function is not in the expected shape (2).'; end if;
    execute replace(d, a, '(app.leads_centre(p.id, new.centre_id))');
  end if;
end $$;

-- ---------------------------------------------------------------- 2. subject teams see their subject

-- Is this a class of a subject the signed-in person looks after (through that subject's team)?
create or replace function app.leads_class_subject(cls uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select app.my_role() is not null and app.my_role() <> 'partner'
     and exists (
       select 1 from public.classes c
         join public.resource_subjects s on lower(trim(s.name)) = lower(trim(c.subject))
        where c.id = cls and s.team_id is not null and app.in_team(s.team_id))
$$;

create or replace function app.subject_lead_sees_student(stu uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.class_students cs
                 where cs.student_id = stu and app.leads_class_subject(cs.class_id))
$$;

-- Reading a class also opens its class list, dates, attendance and assessments. Changing them is unchanged.
create or replace function app.can_read_class(cls uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select app.is_staff()
      or app.is_lead_of(app.class_centre(cls))
      or app.teaches_class(cls)
      or app.partner_sees_class(cls)
      or app.leads_class_subject(cls)
$$;

drop policy if exists read on public.students;
create policy read on public.students for select to authenticated
  using ((select app.is_staff())
      or app.is_lead_of(centre_id)
      or app.teaches_student(id)
      or app.partner_sees_student(id)
      or app.subject_lead_sees_student(id));

-- and the names of the teachers of those classes
drop policy if exists read on public.volunteers;
create policy read on public.volunteers for select to authenticated
  using ((select app.is_staff())
      or (select app.my_role()) = 'centre_lead'
      or id = (select app.my_volunteer())
      or app.subject_leads_volunteer(id));

-- The ids of the subject classes the signed-in person can see this way (so the page can mark them view only).
create or replace function public.my_subject_classes() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select c.id from public.classes c where app.leads_class_subject(c.id)
$$;
revoke all on function public.my_subject_classes() from public, anon;
grant execute on function public.my_subject_classes() to authenticated;
grant execute on function app.leads_centre(uuid, uuid), app.leads_class_subject(uuid), app.subject_lead_sees_student(uuid) to authenticated;
