-- =====================================================================
-- 028: class feedback. Someone watches a volunteer's class and fills in a
-- feedback form, three times a year: Baseline, Midline, Endline.
-- It lives under Tasks in the portal. Run after 027. Safe to re-run.
--
-- Who can set one up:  admin and board -> for any volunteer
--                      centre lead     -> for volunteers of their own centre
-- Who observes:        any login except a partner: the person setting it up
--                      (a lead or board member doing it themselves) or
--                      another volunteer (a peer observation).
-- Who can see it:      the admin team and board, the centre lead of the
--                      volunteer who was observed, whoever set it up and the
--                      observer. The volunteer who was observed sees it only
--                      after a centre lead or board member shares it.
-- =====================================================================

-- The questions on the form. Ratings are 1 to 5; text questions are free writing.
create table if not exists public.class_feedback_questions (
  id         uuid primary key default gen_random_uuid(),
  position   integer not null default 0,
  kind       text not null default 'rating' check (kind in ('rating','text')),
  label      text not null,
  help       text,
  active     boolean not null default true,
  created_at timestamptz not null default now()
);

insert into public.class_feedback_questions (position, kind, label, help)
select * from (values
  (10, 'rating', 'Preparation',            'Had a clear plan and the material ready; started on time.'),
  (20, 'rating', 'Clear explanations',     'Explained ideas simply, at the children''s level, and checked they understood.'),
  (30, 'rating', 'Student engagement',     'Most children took part; quieter children were drawn in.'),
  (40, 'rating', 'Managing the class',     'Kept the class calm and on task; handled interruptions kindly.'),
  (50, 'rating', 'Use of online tools',    'Used screen sharing, the whiteboard, chat or other tools well.'),
  (60, 'rating', 'Pace and use of time',   'The hour was well used: not rushed, not dragging, with time to practise.'),
  (70, 'rating', 'Warmth and encouragement','Was kind, patient and encouraging; children felt safe to try.'),
  (80, 'text',   'What went well',          null),
  (90, 'text',   'What could be better',    null),
  (100,'text',   'Suggested next steps',    'One or two things to try before the next observation.')
) as q(position, kind, label, help)
where not exists (select 1 from public.class_feedback_questions);

create table if not exists public.class_observations (
  id               uuid primary key default gen_random_uuid(),
  volunteer_id     uuid not null references public.volunteers on delete cascade,   -- whose class is observed
  volunteer_name   text,
  round            text not null check (round in ('Baseline','Midline','Endline')),
  cycle            text not null default to_char(now(), 'YYYY'),                   -- the year, e.g. 2027
  observer         uuid not null references public.profiles on delete cascade,
  observer_name    text,
  is_peer          boolean not null default false,                                 -- the observer is a volunteer
  assigned_by      uuid default auth.uid() references public.profiles on delete set null,
  assigned_by_name text,
  class_name       text,
  due_date         date,
  note             text,                                                           -- from whoever set it up, to the observer
  observed_on      date,
  status           text not null default 'To do' check (status in ('To do','Submitted','Shared')),
  average          numeric(3,2),                                                   -- mean of the ratings, once handed in
  submitted_at     timestamptz,
  shared_at        timestamptz,
  shared_by_name   text,
  share_note       text,                                                           -- from the lead, to the volunteer
  created_at       timestamptz not null default now()
);
create index if not exists class_observations_volunteer_idx on public.class_observations (volunteer_id);
create index if not exists class_observations_observer_idx on public.class_observations (observer);

create table if not exists public.class_observation_answers (
  observation_id uuid not null references public.class_observations on delete cascade,
  question_id    uuid not null,
  position       integer not null default 0,
  kind           text not null,
  label          text not null,          -- kept as it was asked, so later edits to the form do not change old feedback
  rating         integer check (rating between 1 and 5),
  comment        text,
  primary key (observation_id, question_id)
);

alter table public.class_feedback_questions enable row level security;
alter table public.class_observations enable row level security;
alter table public.class_observation_answers enable row level security;

-- May the signed-in person set up, edit, share or delete feedback for this volunteer?
create or replace function app.manages_observation_of(p_volunteer uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select app.is_staff() or app.is_lead_of(app.volunteer_centre(p_volunteer))
$$;

-- May this login be the observer of this volunteer's class? Anyone active except a partner, and never yourself.
create or replace function app.can_observe(p_observer uuid, p_volunteer uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles p
                 where p.id = p_observer and p.active and p.role is not null and p.role <> 'partner'
                   and p.volunteer_id is distinct from p_volunteer)
$$;

create or replace function app.can_see_observation(p_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.class_observations o
                 where o.id = p_id and app.my_role() is not null
                   and (app.manages_observation_of(o.volunteer_id)
                        or o.observer = (select auth.uid())
                        or o.assigned_by = (select auth.uid())
                        or (o.status = 'Shared' and o.volunteer_id = app.my_volunteer())))
$$;

drop policy if exists read on public.class_feedback_questions;
create policy read on public.class_feedback_questions for select to authenticated
  using ((select app.my_role()) is not null and (select app.my_role()) <> 'partner');
drop policy if exists write on public.class_feedback_questions;
create policy write on public.class_feedback_questions for all to authenticated
  using ((select app.is_staff())) with check ((select app.is_staff()));

drop policy if exists read on public.class_observations;
create policy read on public.class_observations for select to authenticated
  using ((select app.my_role()) is not null
     and (app.manages_observation_of(volunteer_id)
          or observer = (select auth.uid())
          or assigned_by = (select auth.uid())
          or (status = 'Shared' and volunteer_id = (select app.my_volunteer()))));
drop policy if exists ins on public.class_observations;
create policy ins on public.class_observations for insert to authenticated
  with check (assigned_by = (select auth.uid()) and status = 'To do'
          and app.manages_observation_of(volunteer_id) and app.can_observe(observer, volunteer_id));
drop policy if exists del on public.class_observations;
create policy del on public.class_observations for delete to authenticated
  using (app.manages_observation_of(volunteer_id));

drop policy if exists read on public.class_observation_answers;
create policy read on public.class_observation_answers for select to authenticated
  using (app.can_see_observation(observation_id));

-- Names are filled in by the database, so they cannot be made up.
create or replace function app.fill_observation() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  select v.full_name || coalesce(' (' || v.code || ')', '') into new.volunteer_name from public.volunteers v where v.id = new.volunteer_id;
  select coalesce(nullif(trim(p.full_name), ''), split_part(p.email, '@', 1)) || coalesce(' (' || p.code || ')', ''), p.role = 'volunteer'
    into new.observer_name, new.is_peer from public.profiles p where p.id = new.observer;
  if tg_op = 'INSERT' then
    new.assigned_by_name := app.my_name();
  end if;
  return new;
end $$;
drop trigger if exists class_observations_fill on public.class_observations;
create trigger class_observations_fill before insert or update of volunteer_id, observer on public.class_observations
  for each row execute function app.fill_observation();

-- Change who observes, the round, class, due date or note, while it is still to do.
create or replace function public.edit_observation(p_id uuid, p_observer uuid, p_round text, p_cycle text,
                                                   p_class_name text, p_due date, p_note text) returns void
language plpgsql security definer set search_path = '' as $$
declare o public.class_observations;
begin
  select * into o from public.class_observations where id = p_id;
  if o.id is null or not app.manages_observation_of(o.volunteer_id) then raise exception 'You cannot change this.'; end if;
  if o.status <> 'To do' then raise exception 'This feedback has already been handed in.'; end if;
  if not app.can_observe(p_observer, o.volunteer_id) then raise exception 'That person cannot observe this class.'; end if;
  update public.class_observations
     set observer = p_observer, round = p_round, cycle = coalesce(nullif(trim(p_cycle), ''), cycle),
         class_name = nullif(trim(p_class_name), ''), due_date = p_due, note = nullif(trim(p_note), '')
   where id = p_id;
end $$;

-- The observer saves the form, and hands it in when p_submit is true.
-- p_answers: [{"question_id": "...", "rating": 4, "comment": "..."}]
create or replace function public.save_observation(p_id uuid, p_observed_on date, p_answers jsonb, p_submit boolean default false)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  o public.class_observations;
  missing integer;
begin
  select * into o from public.class_observations where id = p_id;
  if o.id is null or o.observer is distinct from (select auth.uid()) or app.my_role() is null then
    raise exception 'Only the observer can fill in this form.';
  end if;
  if o.status <> 'To do' then raise exception 'This feedback has already been handed in.'; end if;

  delete from public.class_observation_answers where observation_id = p_id;
  insert into public.class_observation_answers (observation_id, question_id, position, kind, label, rating, comment)
  select p_id, q.id, q.position, q.kind, q.label,
         case when q.kind = 'rating' then (a.x->>'rating')::integer end,
         nullif(trim(a.x->>'comment'), '')
    from public.class_feedback_questions q
    left join lateral (select x from jsonb_array_elements(coalesce(p_answers, '[]'::jsonb)) x
                        where x->>'question_id' = q.id::text limit 1) a on true
   where q.active;

  update public.class_observations set observed_on = p_observed_on where id = p_id;
  if not p_submit then return; end if;

  if p_observed_on is null then raise exception 'Enter the date you observed the class.'; end if;
  if p_observed_on > current_date + 1 then raise exception 'The class date cannot be in the future.'; end if;
  select count(*) into missing from public.class_observation_answers
   where observation_id = p_id and kind = 'rating' and rating is null;
  if missing > 0 then raise exception 'Please give a rating for every item (% left).', missing; end if;
  update public.class_observations
     set status = 'Submitted', submitted_at = now(),
         average = (select round(avg(rating), 2) from public.class_observation_answers where observation_id = p_id and kind = 'rating')
   where id = p_id;
end $$;

-- A centre lead or board member sends it back to the observer to fill in again.
create or replace function public.reopen_observation(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.class_observations set status = 'To do', submitted_at = null, shared_at = null, shared_by_name = null
   where id = p_id and status in ('Submitted','Shared') and app.manages_observation_of(volunteer_id);
  if not found then raise exception 'This cannot be reopened.'; end if;
end $$;

-- A centre lead or board member shares it with the volunteer who was observed (or takes it back).
create or replace function public.share_observation(p_id uuid, p_note text default null, p_share boolean default true) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_share then
    update public.class_observations
       set status = 'Shared', shared_at = now(), shared_by_name = app.my_name(), share_note = nullif(trim(p_note), '')
     where id = p_id and status = 'Submitted' and app.manages_observation_of(volunteer_id);
  else
    update public.class_observations set status = 'Submitted', shared_at = null, shared_by_name = null
     where id = p_id and status = 'Shared' and app.manages_observation_of(volunteer_id);
  end if;
  if not found then raise exception 'This cannot be changed.'; end if;
end $$;

-- People who can be picked as the observer. Centre leads may pick a volunteer of any centre.
create or replace function public.observer_choices()
returns table (id uuid, full_name text, code text, role text, centre text, volunteer_id uuid)
language sql stable security definer set search_path = '' as $$
  select p.id, coalesce(nullif(trim(p.full_name), ''), split_part(p.email, '@', 1)), p.code, p.role::text,
         (select c.name from public.centres c where c.id = coalesce(p.centre_id, v.centre_id)), p.volunteer_id
    from public.profiles p left join public.volunteers v on v.id = p.volunteer_id
   where p.active and p.role is not null and p.role <> 'partner'
     and app.my_role() in ('admin','board','centre_lead')
   order by 2
$$;

-- Emails: asked to observe, handed in, shared with the volunteer. They follow the task email switch.
create or replace function app.queue_observation_email() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  s public.mail_settings;
  who uuid;
  subj text;
  body text;
  addr text;
begin
  select * into s from public.mail_settings;
  if not (s.enabled and s.task_emails) then return new; end if;
  if (tg_op = 'INSERT' or new.observer is distinct from old.observer) and new.status = 'To do' then
    if new.observer = new.assigned_by then return new; end if;
    who := new.observer;
    subj := 'Class feedback to give: ' || coalesce(new.volunteer_name, '');
    body := 'You have been asked to observe a class and give feedback.' || E'\n\n'
         || 'Volunteer: ' || coalesce(new.volunteer_name, '') || E'\n'
         || 'Round: ' || new.round || ' ' || new.cycle || E'\n'
         || case when new.class_name is not null then 'Class: ' || new.class_name || E'\n' else '' end
         || case when new.due_date is not null then 'Due: ' || to_char(new.due_date, 'DD Mon YYYY') || E'\n' else '' end
         || 'From: ' || coalesce(new.assigned_by_name, 'Pratyagra') || E'\n'
         || case when new.note is not null then E'\n' || new.note || E'\n' else '' end;
  elsif tg_op = 'UPDATE' and new.status is distinct from old.status and new.status = 'Submitted' and old.status = 'To do' then
    if new.assigned_by is null or new.assigned_by = new.observer then return new; end if;
    who := new.assigned_by;
    subj := 'Class feedback handed in: ' || coalesce(new.volunteer_name, '');
    body := coalesce(new.observer_name, 'The observer') || ' has handed in ' || new.round || ' ' || new.cycle
         || ' feedback on ' || coalesce(new.volunteer_name, '') || '''s class.' || E'\n'
         || 'Read it, then share it with the volunteer when you are ready.' || E'\n';
  elsif tg_op = 'UPDATE' and new.status is distinct from old.status and new.status = 'Shared' then
    select p.id into who from public.profiles p where p.volunteer_id = new.volunteer_id and p.active and p.role is not null limit 1;
    if who is null then return new; end if;
    subj := 'Feedback on your class is ready';
    body := 'Your ' || new.round || ' ' || new.cycle || ' class feedback has been shared with you.' || E'\n'
         || case when new.share_note is not null then E'\n' || new.share_note || E'\n' else '' end;
  else
    return new;
  end if;
  addr := app.mail_address(who);
  if addr is null then return new; end if;
  insert into public.email_outbox (profile_id, to_email, subject, body, kind)
  values (who, addr, 'Pratyagra: ' || subj, body || E'\nOpen it under Tasks > Class feedback: ' || s.portal_url || '/tasks', 'class_feedback');
  return new;
end $$;
drop trigger if exists class_observations_email on public.class_observations;
create trigger class_observations_email after insert or update on public.class_observations
  for each row execute function app.queue_observation_email();

revoke all on public.class_feedback_questions, public.class_observations, public.class_observation_answers from anon, authenticated;
grant select, insert, update, delete on public.class_feedback_questions to authenticated;
grant select, insert, delete on public.class_observations to authenticated;
grant select on public.class_observation_answers to authenticated;
revoke all on function public.edit_observation(uuid, uuid, text, text, text, date, text), public.save_observation(uuid, date, jsonb, boolean),
  public.reopen_observation(uuid), public.share_observation(uuid, text, boolean), public.observer_choices() from public, anon;
grant execute on function public.edit_observation(uuid, uuid, text, text, text, date, text), public.save_observation(uuid, date, jsonb, boolean),
  public.reopen_observation(uuid), public.share_observation(uuid, text, boolean), public.observer_choices() to authenticated;
revoke all on function app.fill_observation(), app.queue_observation_email() from public, anon, authenticated;
grant execute on function app.manages_observation_of(uuid), app.can_see_observation(uuid), app.can_observe(uuid, uuid) to authenticated;
