-- =====================================================================
-- 046: one exam for several classes. Run after 045. Safe to re-run.
--
-- A centre lead (or the board or admin team) can set up an exam once and
-- give it to several classes. Each class gets its own copy, so each
-- class's teacher enters the marks for their own students as before;
-- the copies share a group so the lead can follow which classes have
-- reported and change the details for all of them together.
-- Who may set up an exam and who may enter marks is unchanged:
-- volunteers still cannot create or change an exam.
-- =====================================================================

alter table public.assessments add column if not exists group_id uuid;
create index if not exists assessments_group_idx on public.assessments (group_id) where group_id is not null;
-- a class has a shared exam only once
create unique index if not exists assessments_group_class_key on public.assessments (group_id, class_id) where group_id is not null;
