-- =====================================================================
-- 040: a class no longer needs a program. Run after 039. Safe to re-run.
--
-- Classes are now organised by subject. The Program box is gone from the
-- class form and from the "new class" request. Programs that classes
-- already have are kept, and partner access by program still works for
-- those classes.
-- =====================================================================

alter table public.classes alter column program_id drop not null;

do $$
declare d text; a text;
begin
  d := pg_get_functiondef((select p.oid from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                            where n.nspname = 'public' and p.proname = 'request_schedule'));
  a := 'p_centre is null or p_program is null or';
  if position(a in d) = 0 then return; end if;   -- already done
  d := replace(d, a, 'p_centre is null or');
  d := replace(d, 'Choose the centre, the program and at least one class day.', 'Choose the centre and at least one class day.');
  execute d;
end $$;
