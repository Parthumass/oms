-- =====================================================================
-- 041: a teacher can ask to cancel or move one date of their class.
-- Run after 040. Safe to re-run.
--
-- A volunteer cannot cancel a class themselves. They ask, giving a reason:
--   * cancel: that one date is off, or
--   * move:   that one date is off and the class runs on another date
--             (and time) instead.
-- The centre lead of the class's centre decides; the board and admin team
-- can decide too (and do so when a centre has no lead).
-- On approval the date is cancelled, and for a move an extra class is
-- added on the new date in the same room or own classroom.
-- =====================================================================

create table if not exists public.class_change_requests (
  id              uuid primary key default gen_random_uuid(),
  class_id        uuid not null references public.classes on delete cascade,
  class_date      date not null,                 -- the date being cancelled or moved
  kind            text not null check (kind in ('cancel', 'move')),
  new_date        date,
  new_start_time  time,                          -- null: the class's usual time
  reason          text not null,
  status          text not null default 'Waiting' check (status in ('Waiting', 'Approved', 'Declined', 'Withdrawn')),
  requested_by    uuid default auth.uid() references public.profiles on delete cascade,
  requester_name  text,
  decided_by_name text,
  decision_note   text,
  decided_at      timestamptz,
  created_at      timestamptz not null default now(),
  check (kind = 'cancel' or new_date is not null)
);
create unique index if not exists class_change_requests_one_waiting on public.class_change_requests (class_id, class_date) where status = 'Waiting';
alter table public.class_change_requests enable row level security;

drop policy if exists read on public.class_change_requests;
create policy read on public.class_change_requests for select to authenticated
  using (requested_by = (select auth.uid()) or (select app.is_staff()) or app.is_lead_of(app.class_centre(class_id)));
revoke all on public.class_change_requests from anon, authenticated;
grant select on public.class_change_requests to authenticated;

-- Ask to cancel or move one date of a class you teach.
create or replace function public.request_class_change(p_class uuid, p_date date, p_kind text, p_reason text, p_new_date date default null, p_new_time time default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare c public.classes; v_id uuid; v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if app.my_role() is null or not app.is_class_volunteer(p_class) then raise exception 'Only a teacher of this class can ask for this.'; end if;
  select * into c from public.classes where id = p_class;
  if not found or not c.active then raise exception 'That class is not running.'; end if;
  if p_kind not in ('cancel', 'move') then raise exception 'Choose cancel or move.'; end if;
  if p_date is null or p_date < v_today then raise exception 'Choose a class date from today onwards.'; end if;
  if not (extract(dow from p_date)::int = any (c.weekdays))
     or (c.start_date is not null and p_date < c.start_date) or (c.end_date is not null and p_date > c.end_date) then
    raise exception 'This class does not run on that date.';
  end if;
  if app.class_off(p_class, p_date) then raise exception 'The class is already off on that date.'; end if;
  if length(trim(coalesce(p_reason, ''))) < 3 then raise exception 'Say why. A few words are enough.'; end if;
  if p_kind = 'move' then
    if p_new_date is null or p_new_date < v_today then raise exception 'Choose the new date, from today onwards.'; end if;
    if p_new_date = p_date and coalesce(p_new_time, c.start_time) = c.start_time then raise exception 'The new date and time are the same as now.'; end if;
  end if;
  begin
    insert into public.class_change_requests (class_id, class_date, kind, new_date, new_start_time, reason, requested_by, requester_name)
    values (p_class, p_date, p_kind, case when p_kind = 'move' then p_new_date end, case when p_kind = 'move' then p_new_time end,
            trim(p_reason), (select auth.uid()), app.my_name())
    returning id into v_id;
  exception when unique_violation then
    raise exception 'You have already asked about that date. Withdraw that request first.';
  end;
  return v_id;
end $$;

-- Approve or decline. The centre lead of the class's centre, the board or the admin team.
create or replace function public.decide_class_change(p_id uuid, p_approve boolean, p_note text default null)
returns text language plpgsql security definer set search_path = '' as $$
declare r public.class_change_requests; c public.classes; v_req uuid; v_time time;
begin
  select * into r from public.class_change_requests where id = p_id for update;
  if not found then raise exception 'That request no longer exists.'; end if;
  if not (app.is_staff() or app.is_lead_of(app.class_centre(r.class_id))) then raise exception 'Only the centre lead, the board or the admin team can decide this.'; end if;
  if r.status <> 'Waiting' then raise exception 'This request has already been answered.'; end if;
  if not p_approve then
    update public.class_change_requests set status = 'Declined', decided_by_name = app.my_name(), decision_note = nullif(trim(coalesce(p_note, '')), ''), decided_at = now() where id = p_id;
    return 'Declined';
  end if;
  select * into c from public.classes where id = r.class_id;
  if r.kind = 'move' then
    v_time := coalesce(r.new_start_time, c.start_time);
    if v_time is null then raise exception 'This class has no start time. Set one on the class first.'; end if;
    insert into public.schedule_requests (kind, title, centre_id, class_id, start_date, start_time, duration_min, room_id, own_room, meeting_link, note,
                                          requested_by, requester_name, teacher_id, status, decided_by_name, decided_at)
    values ('extra_class', c.name, c.centre_id, c.id, r.new_date, v_time, coalesce(c.duration_min, 60), c.room_id, c.own_room, c.meeting_link,
            'Moved from ' || to_char(r.class_date, 'DD Mon YYYY') || ': ' || r.reason,
            r.requested_by, r.requester_name, c.volunteer_id, 'Approved', app.my_name(), now())
    returning id into v_req;
    perform app.apply_schedule(v_req);   -- refuses if the room is taken at the new time
  end if;
  insert into public.class_cancellations (class_id, cancel_date, reason)
  values (r.class_id, r.class_date, case when r.kind = 'move' then 'Moved to ' || to_char(r.new_date, 'DD Mon') || '. ' else '' end || r.reason || ' (asked by ' || coalesce(r.requester_name, 'the teacher') || ')')
  on conflict (class_id, cancel_date) do nothing;
  update public.class_change_requests set status = 'Approved', decided_by_name = app.my_name(), decision_note = nullif(trim(coalesce(p_note, '')), ''), decided_at = now() where id = p_id;
  return 'Approved';
end $$;

-- Take back a request that has not been answered yet.
create or replace function public.withdraw_class_change(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.class_change_requests set status = 'Withdrawn', decided_at = now()
   where id = p_id and requested_by = (select auth.uid()) and status = 'Waiting';
  if not found then raise exception 'Only your own request that is still waiting can be withdrawn.'; end if;
end $$;

revoke all on function public.request_class_change(uuid, date, text, text, date, time), public.decide_class_change(uuid, boolean, text), public.withdraw_class_change(uuid) from public, anon;
grant execute on function public.request_class_change(uuid, date, text, text, date, time), public.decide_class_change(uuid, boolean, text), public.withdraw_class_change(uuid) to authenticated;
