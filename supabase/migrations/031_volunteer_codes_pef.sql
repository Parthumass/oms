-- =====================================================================
-- 031: every volunteer has one PEF code. Run after 030. Safe to re-run.
--
-- A volunteer's code used to start with their home centre's code
-- (HDLC0001V). A volunteer can move centre, teach at several, or sit on
-- a team, so the code now always starts with PEF (PEF0001V) and never
-- depends on the centre. The home centre is still recorded on the
-- volunteer and can change freely.
-- Students belong to one centre and keep their centre code (BPL0001S).
-- Demo records under the TEST centre keep their TEST code.
-- =====================================================================

create or replace function app.assign_code() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  prefix text;
  n integer;
begin
  if coalesce(new.code, '') <> '' then return new; end if;
  select code into prefix from public.centres where id = new.centre_id;
  -- volunteers: always PEF (the demo centre apart); students: their centre
  if tg_argv[0] = 'V' and prefix is distinct from 'TEST' then prefix := 'PEF'; end if;
  prefix := coalesce(prefix, 'PEF');
  loop
    insert into app.counters (key, last) values (prefix || tg_argv[0], 1)
      on conflict (key) do update set last = app.counters.last + 1
      returning last into n;
    new.code := prefix || lpad(n::text, 4, '0') || tg_argv[0];
    -- skip a number that is somehow already taken
    exit when tg_table_name <> 'volunteers' or not exists (select 1 from public.volunteers v where v.code = new.code);
  end loop;
  return new;
end $$;

-- Volunteers who already have a centre code move to the next PEF numbers.
do $$
declare
  r record;
  n integer;
  c text;
begin
  for r in select v.id, v.code from public.volunteers v
            where v.code is not null and v.code !~ '^PEF' and v.code !~ '^TEST' order by v.code loop
    loop
      insert into app.counters (key, last) values ('PEFV', 1)
        on conflict (key) do update set last = app.counters.last + 1
        returning last into n;
      c := 'PEF' || lpad(n::text, 4, '0') || 'V';
      exit when not exists (select 1 from public.volunteers v where v.code = c);
    end loop;
    update public.volunteers set code = c where id = r.id;
    update public.profiles set code = c where volunteer_id = r.id and code = r.code;
    update public.team_members set person_code = c where volunteer_id = r.id;
  end loop;
end $$;
