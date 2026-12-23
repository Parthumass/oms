-- =====================================================================
-- 037: folders for resources. Run after 036. Safe to re-run.
--
-- Inside each subject, resources can be sorted into folders, and folders
-- into folders (for example English > Class 6 > Term 1), like a drive.
--
-- A folder can be hidden. A hidden folder, the folders inside it and the
-- resources inside them are not shown at all to anyone except
--   * the people who look after that subject (and the board and admin team), and
--   * a person who has been given a resource inside it: they see that one
--     resource and the folders that lead to it, nothing else.
-- The database enforces this, not just the page.
-- =====================================================================

create table if not exists public.resource_folders (
  id              uuid primary key default gen_random_uuid(),
  subject_id      uuid not null references public.resource_subjects on delete restrict,
  parent_id       uuid references public.resource_folders on delete restrict,   -- null: at the top of the subject
  name            text not null check (length(trim(name)) > 0),
  hidden          boolean not null default false,
  created_by_name text,
  created_at      timestamptz not null default now()
);
create unique index if not exists resource_folders_name_key
  on public.resource_folders (subject_id, coalesce(parent_id, '00000000-0000-0000-0000-000000000000'::uuid), lower(name));
create index if not exists resource_folders_parent_idx on public.resource_folders (parent_id);

alter table public.resources add column if not exists folder_id uuid references public.resource_folders on delete restrict;
create index if not exists resources_folder_idx on public.resources (folder_id);

alter table public.resource_folders enable row level security;

-- Is this folder, or any folder above it, hidden?
create or replace function app.folder_hidden(p_folder uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  with recursive up as (
    select f.id, f.parent_id, f.hidden from public.resource_folders f where f.id = p_folder
    union
    select f.id, f.parent_id, f.hidden from public.resource_folders f join up on f.id = up.parent_id
  )
  select coalesce(bool_or(up.hidden), false) from up
$$;

-- May the signed-in person know this resource exists?
create or replace function app.sees_resource(p_resource uuid, p_subject uuid, p_folder uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select p_folder is null
      or not app.folder_hidden(p_folder)
      or app.manages_subject(p_subject)
      or exists (select 1 from public.resource_requests q
                 where q.resource_id = p_resource and q.requested_by = (select auth.uid()) and q.status = 'Approved')
$$;

-- May the signed-in person know this folder exists?
-- A hidden folder shows for someone who was given a resource in it or below it.
create or replace function app.sees_folder(p_folder uuid, p_subject uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select not app.folder_hidden(p_folder)
      or app.manages_subject(p_subject)
      or exists (
        with recursive down as (
          select p_folder as id
          union
          select f.id from public.resource_folders f join down d on f.parent_id = d.id
        )
        select 1 from public.resources r
          join public.resource_requests q on q.resource_id = r.id
         where r.folder_id in (select d.id from down d)
           and q.requested_by = (select auth.uid()) and q.status = 'Approved')
$$;

drop policy if exists read on public.resource_folders;
create policy read on public.resource_folders for select to authenticated
  using ((select app.my_role()) is not null and (select app.my_role()) <> 'partner' and app.sees_folder(id, subject_id));

-- The list of resources no longer includes what is in a hidden folder.
drop policy if exists read on public.resources;
create policy read on public.resources for select to authenticated
  using ((select app.my_role()) is not null and (select app.my_role()) <> 'partner' and app.sees_resource(id, subject_id, folder_id));

-- Add a folder (p_id null), or rename, move, hide or show one.
create or replace function public.save_resource_folder(p_id uuid, p_subject uuid, p_parent uuid, p_name text, p_hidden boolean)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid := p_id;
  v_subject uuid := p_subject;
  v_name text := nullif(trim(coalesce(p_name, '')), '');
begin
  if v_id is not null then
    select f.subject_id into v_subject from public.resource_folders f where f.id = v_id;
    if not found then raise exception 'That folder no longer exists.'; end if;
  end if;
  if v_subject is null or not app.manages_subject(v_subject) then raise exception 'Only the team that looks after this subject can change its folders.'; end if;
  if v_name is null then raise exception 'Give the folder a name.'; end if;
  if p_parent is not null then
    if not exists (select 1 from public.resource_folders f where f.id = p_parent and f.subject_id = v_subject) then
      raise exception 'A folder can only go inside another folder of the same subject.';
    end if;
    if v_id is not null and exists (
      with recursive down as (
        select v_id as id
        union
        select f.id from public.resource_folders f join down d on f.parent_id = d.id
      ) select 1 from down d where d.id = p_parent) then
      raise exception 'A folder cannot be moved inside itself.';
    end if;
  end if;
  begin
    if v_id is null then
      insert into public.resource_folders (subject_id, parent_id, name, hidden, created_by_name)
      values (v_subject, p_parent, v_name, coalesce(p_hidden, false), app.my_name()) returning id into v_id;
    else
      update public.resource_folders set parent_id = p_parent, name = v_name, hidden = coalesce(p_hidden, false) where id = v_id;
    end if;
  exception when unique_violation then
    raise exception 'There is already a folder with that name here.';
  end;
  return v_id;
end $$;

-- Delete a folder. It has to be empty first, so nothing is lost by accident.
create or replace function public.delete_resource_folder(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_subject uuid;
begin
  select f.subject_id into v_subject from public.resource_folders f where f.id = p_id;
  if not found then raise exception 'That folder no longer exists.'; end if;
  if not app.manages_subject(v_subject) then raise exception 'Only the team that looks after this subject can change its folders.'; end if;
  if exists (select 1 from public.resource_folders f where f.parent_id = p_id)
     or exists (select 1 from public.resources r where r.folder_id = p_id) then
    raise exception 'Move or delete what is inside this folder first.';
  end if;
  delete from public.resource_folders where id = p_id;
end $$;

-- Add a resource (p_id null) or change one, now with the folder it sits in (null: the top of the subject).
create or replace function public.save_resource(p_id uuid, p_subject uuid, p_title text, p_description text, p_level text, p_word text, p_pdf text, p_folder uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid := p_id;
  v_word text := app.clean_link(p_word);
  v_pdf text := app.clean_link(p_pdf);
begin
  if not app.manages_subject(p_subject) then raise exception 'Only the team that looks after this subject can add or change its resources.'; end if;
  if not exists (select 1 from public.resource_subjects s where s.id = p_subject) then raise exception 'That subject does not exist.'; end if;
  if nullif(trim(coalesce(p_title, '')), '') is null then raise exception 'Give the resource a name.'; end if;
  if v_word is null and v_pdf is null then raise exception 'Add the Word link, the PDF link, or both.'; end if;
  if p_folder is not null and not exists (select 1 from public.resource_folders f where f.id = p_folder and f.subject_id = p_subject) then
    raise exception 'That folder is not in this subject. Choose a folder again.';
  end if;
  if v_id is null then
    insert into public.resources (subject_id, folder_id, title, description, level, has_word, has_pdf, added_by, added_by_name)
    values (p_subject, p_folder, trim(p_title), nullif(trim(coalesce(p_description, '')), ''), nullif(trim(coalesce(p_level, '')), ''),
            v_word is not null, v_pdf is not null, (select auth.uid()), app.my_name())
    returning id into v_id;
  else
    -- moving a resource needs both subjects
    if not app.manages_subject(app.resource_subject(v_id)) then raise exception 'Only the team that looks after this subject can add or change its resources.'; end if;
    update public.resources set subject_id = p_subject, folder_id = p_folder, title = trim(p_title),
           description = nullif(trim(coalesce(p_description, '')), ''), level = nullif(trim(coalesce(p_level, '')), ''),
           has_word = v_word is not null, has_pdf = v_pdf is not null, updated_at = now()
     where id = v_id;
    if not found then raise exception 'That resource no longer exists.'; end if;
  end if;
  insert into public.resource_links (resource_id, word_link, pdf_link) values (v_id, v_word, v_pdf)
  on conflict (resource_id) do update set word_link = excluded.word_link, pdf_link = excluded.pdf_link;
  return v_id;
end $$;

-- The older form without a folder: the resource stays where it is, or goes to the top if its subject changes.
create or replace function public.save_resource(p_id uuid, p_subject uuid, p_title text, p_description text, p_level text, p_word text, p_pdf text)
returns uuid language sql security definer set search_path = '' as $$
  select public.save_resource(p_id, p_subject, p_title, p_description, p_level, p_word, p_pdf,
    (select r.folder_id from public.resources r where r.id = p_id and r.subject_id = p_subject))
$$;

-- Ask to open one resource, saying why. A resource you cannot see cannot be asked for.
create or replace function public.request_resource(p_resource uuid, p_reason text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_me uuid := (select auth.uid());
begin
  if app.my_role() is null or app.my_role() = 'partner' then raise exception 'You do not have permission to do that.'; end if;
  if not exists (select 1 from public.resources r where r.id = p_resource and app.sees_resource(r.id, r.subject_id, r.folder_id)) then raise exception 'That resource no longer exists.'; end if;
  if app.manages_subject(app.resource_subject(p_resource)) then raise exception 'You look after this subject, so you can already open it.'; end if;
  if length(trim(coalesce(p_reason, ''))) < 3 then raise exception 'Say why you need this resource. A few words are enough.'; end if;
  if exists (select 1 from public.resource_requests q where q.resource_id = p_resource and q.requested_by = v_me and q.status in ('Waiting', 'Approved')) then
    raise exception 'You have already asked for this resource.';
  end if;
  insert into public.resource_requests (resource_id, requested_by, requester_name, reason)
  values (p_resource, v_me, app.my_name(), trim(p_reason)) returning id into v_id;
  return v_id;
end $$;

revoke all on public.resource_folders from anon, authenticated;
grant select on public.resource_folders to authenticated;
revoke all on function public.save_resource_folder(uuid, uuid, uuid, text, boolean), public.delete_resource_folder(uuid),
  public.save_resource(uuid, uuid, text, text, text, text, text, uuid) from public, anon;
grant execute on function public.save_resource_folder(uuid, uuid, uuid, text, boolean), public.delete_resource_folder(uuid),
  public.save_resource(uuid, uuid, text, text, text, text, text, uuid) to authenticated;
grant execute on function app.folder_hidden(uuid), app.sees_resource(uuid, uuid, uuid), app.sees_folder(uuid, uuid) to authenticated;
