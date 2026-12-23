-- =====================================================================
-- 036: holidays, and cancelling a class on one date. Run after 035.
-- Safe to re-run.
--
-- A holiday has a name and a date (or a run of dates). It is for every
-- centre, or for one centre. On a holiday every regular class of those
-- centres is off: the calendar shows it struck through, the attendance
-- sheet stops offering that date, and the daily email leaves it out.
-- The admin team and the board set holidays for everyone or for one
-- centre; a centre lead sets them for their own centre.
--
-- One class can also be cancelled on one date (for example the teacher
-- is unwell and nobody can take it). The admin team, the board and the
-- centre lead of that class can do this, and can bring it back.
--
-- Nothing is deleted: the class itself, its students and its earlier
-- attendance stay as they are.
-- =====================================================================

create table if not exists public.holidays (
  id              uuid primary key default gen_random_uuid(),
  name            text not null check (length(trim(name)) > 0),
  start_date      date not null,
  end_date        date not null,
  centre_id       uuid references public.centres on delete cascade,   -- null = every centre
  created_by      uuid default auth.uid(),
  created_by_name text,
  created_at      timestamptz not null default now(),
  check (end_date >= start_date and end_date <= start_date + 60)
);
create index if not exists holidays_dates_idx on public.holidays (start_date, end_date);

create table if not exists public.class_cancellations (
  class_id          uuid not null references public.classes on delete cascade,
  cancel_date       date not null,
  reason            text,
  cancelled_by      uuid default auth.uid(),
  cancelled_by_name text,
  created_at        timestamptz not null default now(),
  primary key (class_id, cancel_date)
);

alter table public.holidays enable row level security;
alter table public.class_cancellations enable row level security;

-- Is this class off on this day: cancelled for that date, or a holiday at its centre?
create or replace function app.class_off(p_class uuid, p_day date) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.class_cancellations k where k.class_id = p_class and k.cancel_date = p_day)
      or exists (select 1 from public.holidays h
                  where p_day between h.start_date and h.end_date
                    and (h.centre_id is null or h.centre_id = app.class_centre(p_class)))
$$;

-- Holidays: everyone with a role can see them.
drop policy if exists read on public.holidays;
create policy read on public.holidays for select to authenticated
  using ((select app.my_role()) is not null);
drop policy if exists write on public.holidays;
create policy write on public.holidays for all to authenticated
  using ((select app.is_staff()) or (centre_id is not null and app.is_lead_of(centre_id)))
  with check ((select app.is_staff()) or (centre_id is not null and app.is_lead_of(centre_id)));

-- Cancelled dates: visible to whoever can see the class.
drop policy if exists read on public.class_cancellations;
create policy read on public.class_cancellations for select to authenticated
  using ((select app.my_role()) is not null and exists (select 1 from public.classes c where c.id = class_id));
drop policy if exists write on public.class_cancellations;
create policy write on public.class_cancellations for all to authenticated
  using ((select app.is_staff()) or app.is_lead_of(app.class_centre(class_id)))
  with check ((select app.is_staff()) or app.is_lead_of(app.class_centre(class_id)));

-- Who set it, filled in by the database.
create or replace function app.stamp_holiday() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  new.created_by := (select auth.uid()); new.created_by_name := app.my_name();
  new.name := trim(new.name);
  return new;
end $$;
drop trigger if exists holidays_stamp on public.holidays;
create trigger holidays_stamp before insert on public.holidays for each row execute function app.stamp_holiday();

create or replace function app.stamp_cancellation() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  new.cancelled_by := (select auth.uid()); new.cancelled_by_name := app.my_name();
  new.reason := nullif(trim(coalesce(new.reason, '')), '');
  return new;
end $$;
drop trigger if exists class_cancellations_stamp on public.class_cancellations;
create trigger class_cancellations_stamp before insert on public.class_cancellations for each row execute function app.stamp_cancellation();

revoke all on public.holidays, public.class_cancellations from anon;
grant select, insert, update, delete on public.holidays, public.class_cancellations to authenticated;
grant execute on function app.class_off(uuid, date) to authenticated;

-- The daily email: leave out classes that are off today, and do not ask for
-- yesterday's attendance when yesterday's class was off.
do $$
declare d text; a text; b text;
begin
  d := pg_get_functiondef('app.build_digest(uuid, date)'::regprocedure);
  if position('app.class_off' in d) > 0 then return; end if;
  a := 'and dow = any (c.weekdays)';
  b := 'and ydow = any (c.weekdays)';
  if position(a in d) = 0 or position(b in d) = 0 then raise exception 'The daily email function is not in the expected shape.'; end if;
  d := replace(d, a, a || ' and not app.class_off(c.id, p_day)');
  d := replace(d, b, b || ' and not app.class_off(c.id, p_day - 1)');
  execute d;
end $$;
