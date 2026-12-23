-- =====================================================================
-- 033: a student's class and section are two fields. Run after 032.
-- Safe to re-run.
--
-- "Class / standard" used to hold both, for example "6A". The class
-- number stays in standard ("6") and the section moves to its own
-- field ("A"), so lists can be filtered and sorted by either.
-- =====================================================================

alter table public.students add column if not exists section text;

-- Existing values such as "6A", "6 a" or "6-A": split them.
update public.students
   set standard = (regexp_match(standard, '^\s*(\d{1,2})\s*-?\s*([A-Za-z])\s*$'))[1],
       section  = upper((regexp_match(standard, '^\s*(\d{1,2})\s*-?\s*([A-Za-z])\s*$'))[2])
 where section is null and standard ~ '^\s*\d{1,2}\s*-?\s*[A-Za-z]\s*$';
