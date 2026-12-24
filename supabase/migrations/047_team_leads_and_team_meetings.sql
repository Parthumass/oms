-- =====================================================================
-- 047: team leads, and meetings that belong to a team.
-- Run after 046. Safe to re-run.
--
-- A member of a team can be marked as its lead (by the board or admin
-- team only). A team lead can add meetings for that team, change or
-- cancel them, choose which team members are invited and send the
-- Google Calendar invites. Such a meeting is "Invited only": it shows
-- on the calendar of the people invited, not for everyone.
-- A team lead cannot touch any other meeting, cannot invite people who
-- are not in the team, and cannot make themselves or anyone else a lead.
-- =====================================================================

alter table public.team_members add column if not exists is_lead boolean not null default false;
alter table public.training_sessions add column if not exists team_id uuid references public.teams on delete set null;
create index if not exists training_sessions_team_idx on public.training_sessions (team_id) where team_id is not null;

-- Is the signed-in person a lead of this team?
create or replace function app.leads_team(p_team uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select app.my_role() is not null and exists (
    select 1 from public.team_members m
     where m.team_id = p_team and m.is_lead
       and (m.profile_id = (select auth.uid()) or m.volunteer_id = app.my_volunteer()))
$$;

create or replace function app.training_team(ts uuid) returns uuid
language sql stable security definer set search_path = '' as $$
  select team_id from public.training_sessions where id = ts
$$;

-- Is this a meeting of a team the signed-in person leads?
create or replace function app.leads_training(ts uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.training_sessions s where s.id = ts and s.team_id is not null and app.leads_team(s.team_id))
$$;

create or replace function app.volunteer_in_team(p_volunteer uuid, p_team uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.team_members m where m.team_id = p_team and m.volunteer_id = p_volunteer)
$$;

-- The teams the signed-in person leads.
create or replace function public.my_led_teams() returns table (id uuid, name text)
language sql stable security definer set search_path = '' as $$
  select t.id, t.name from public.teams t where t.active and app.leads_team(t.id) order by t.name
$$;
revoke all on function public.my_led_teams() from public, anon;
grant execute on function public.my_led_teams() to authenticated;

-- A team lead manages the team's own meetings: invited only, not tied to a centre.
drop policy if exists team_lead on public.training_sessions;
create policy team_lead on public.training_sessions for all to authenticated
  using (team_id is not null and app.leads_team(team_id))
  with check (team_id is not null and app.leads_team(team_id) and audience = 'Invited only' and centre_id is null and topic_id is null);

-- ...and who is invited to them, among the team's members.
drop policy if exists team_lead on public.training_invites;
create policy team_lead on public.training_invites for all to authenticated
  using (app.leads_training(session_id))
  with check (app.leads_training(session_id) and app.volunteer_in_team(volunteer_id, app.training_team(session_id)));

drop policy if exists team_lead on public.training_invites_logins;
create policy team_lead on public.training_invites_logins for all to authenticated
  using (app.leads_training(session_id))
  with check (app.leads_training(session_id) and app.login_in_team(profile_id, app.training_team(session_id)));

-- Sending calendar invites, and seeing who they reach, is open to the team lead for the team's meetings.
create or replace function app.can_manage_session(p_session uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.training_sessions ts where ts.id = p_session
                 and (app.is_staff() or (app.is_lead_of(ts.centre_id) and ts.audience <> 'Board only')
                      or (ts.team_id is not null and app.leads_team(ts.team_id))))
$$;

create or replace function public.send_meeting_invites(p_session uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not app.can_manage_session(p_session) then raise exception 'Only the centre lead, the team lead or the admin team can do this.'; end if;
  update public.training_sessions ts
     set cal_wanted = true, cal_dirty = true, cal_version = ts.cal_version + 1, cal_error = null
   where ts.id = p_session;
end $$;

grant execute on function app.leads_team(uuid), app.training_team(uuid), app.leads_training(uuid), app.volunteer_in_team(uuid, uuid) to authenticated;
