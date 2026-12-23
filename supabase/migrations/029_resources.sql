-- =====================================================================
-- 029: resources. A library of teaching material, one tab per subject.
-- Run after 028. Safe to re-run.
--
-- Each subject points at one team (for example the English curriculum
-- team). The members of that team, and the board and admin team, add the
-- resources of that subject and decide who may open them.
--
-- A resource is a pair of links (a Word copy and a PDF copy, usually in
-- Google Drive), never a file stored here. Everyone except partners can
-- see the list of resources. The links themselves are in a separate
-- table that the database shows only to
--   * the people who look after that subject, and
--   * a person whose request for that one resource was approved.
-- A person asks for one resource at a time and has to say why.
-- Approved access stays until it is removed.
-- =====================================================================

create table if not exists public.resource_subjects (
  id         uuid primary key default gen_random_uuid(),
  name       text not null unique,
  team_id    uuid references public.teams on delete set null,   -- who adds resources and approves requests
  sort       integer not null default 0,
  active     boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.resources (
  id            uuid primary key default gen_random_uuid(),
  subject_id    uuid not null references public.resource_subjects on delete restrict,
  title         text not null check (length(trim(title)) > 0),
  description   text,
  level         text,                               -- who it is for, e.g. "Classes 1 to 3"
  has_word      boolean not null default false,     -- which copies exist; the links are in resource_links
  has_pdf       boolean not null default false,
  added_by      uuid default auth.uid(),
  added_by_name text,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists resources_subject_idx on public.resources (subject_id);

-- The protected part. Read rules are stricter than for public.resources.
create table if not exists public.resource_links (
  resource_id uuid primary key references public.resources on delete cascade,
  word_link   text,
  pdf_link    text,
  check (word_link is not null or pdf_link is not null)
);

create table if not exists public.resource_requests (
  id              uuid primary key default gen_random_uuid(),
  resource_id     uuid not null references public.resources on delete cascade,
  requested_by    uuid not null references public.profiles on delete cascade,
  requester_name  text,
  reason          text not null check (length(trim(reason)) >= 10),
  status          text not null default 'Waiting' check (status in ('Waiting', 'Approved', 'Declined', 'Removed')),
  decided_by      uuid,
  decided_by_name text,
  decided_at      timestamptz,
  decision_note   text,
  created_at      timestamptz not null default now()
);
-- one live request per person per resource
create unique index if not exists resource_requests_live_key on public.resource_requests (resource_id, requested_by) where status in ('Waiting', 'Approved');
create index if not exists resource_requests_by_idx on public.resource_requests (requested_by);

alter table public.resource_subjects enable row level security;
alter table public.resources enable row level security;
alter table public.resource_links enable row level security;
alter table public.resource_requests enable row level security;

-- Does the signed-in person look after this subject? The board and admin team always do.
create or replace function app.manages_subject(p_subject uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select app.is_staff()
      or exists (select 1 from public.resource_subjects s
                 where s.id = p_subject and s.team_id is not null and app.in_team(s.team_id))
$$;

create or replace function app.resource_subject(p_resource uuid) returns uuid
language sql stable security definer set search_path = '' as $$
  select r.subject_id from public.resources r where r.id = p_resource
$$;

-- May the signed-in person open this resource's links?
create or replace function app.can_open_resource(p_resource uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select app.my_role() is not null and app.my_role() <> 'partner'
     and (app.manages_subject(app.resource_subject(p_resource))
          or exists (select 1 from public.resource_requests q
                     where q.resource_id = p_resource and q.requested_by = (select auth.uid()) and q.status = 'Approved'))
$$;

-- Subjects: everyone except partners reads; the board and admin team set them up.
drop policy if exists read on public.resource_subjects;
create policy read on public.resource_subjects for select to authenticated
  using ((select app.my_role()) is not null and (select app.my_role()) <> 'partner');
drop policy if exists write on public.resource_subjects;
create policy write on public.resource_subjects for all to authenticated
  using ((select app.is_staff())) with check ((select app.is_staff()));

-- The list of resources: everyone except partners. Added and changed through save_resource only.
drop policy if exists read on public.resources;
create policy read on public.resources for select to authenticated
  using ((select app.my_role()) is not null and (select app.my_role()) <> 'partner');
drop policy if exists del on public.resources;
create policy del on public.resources for delete to authenticated
  using (app.manages_subject(subject_id));

-- The links: only with access.
drop policy if exists read on public.resource_links;
create policy read on public.resource_links for select to authenticated
  using (app.can_open_resource(resource_id));

-- Requests: your own, and those for subjects you look after. Changed through the functions below only.
drop policy if exists read on public.resource_requests;
create policy read on public.resource_requests for select to authenticated
  using ((select app.my_role()) is not null
     and (requested_by = (select auth.uid()) or app.manages_subject(app.resource_subject(resource_id))));

-- A link has to be a web address.
create or replace function app.clean_link(p_link text) returns text
language plpgsql immutable set search_path = '' as $$
declare v text := nullif(trim(coalesce(p_link, '')), '');
begin
  if v is null then return null; end if;
  if v !~* '^https://[^\s]+$' then raise exception 'A link has to start with https://'; end if;
  return v;
end $$;

-- Add a resource (p_id null) or change one.
create or replace function public.save_resource(p_id uuid, p_subject uuid, p_title text, p_description text, p_level text, p_word text, p_pdf text)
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
  if v_id is null then
    insert into public.resources (subject_id, title, description, level, has_word, has_pdf, added_by, added_by_name)
    values (p_subject, trim(p_title), nullif(trim(coalesce(p_description, '')), ''), nullif(trim(coalesce(p_level, '')), ''),
            v_word is not null, v_pdf is not null, (select auth.uid()), app.my_name())
    returning id into v_id;
  else
    -- moving a resource needs both subjects
    if not app.manages_subject(app.resource_subject(v_id)) then raise exception 'Only the team that looks after this subject can add or change its resources.'; end if;
    update public.resources set subject_id = p_subject, title = trim(p_title),
           description = nullif(trim(coalesce(p_description, '')), ''), level = nullif(trim(coalesce(p_level, '')), ''),
           has_word = v_word is not null, has_pdf = v_pdf is not null, updated_at = now()
     where id = v_id;
    if not found then raise exception 'That resource no longer exists.'; end if;
  end if;
  insert into public.resource_links (resource_id, word_link, pdf_link) values (v_id, v_word, v_pdf)
  on conflict (resource_id) do update set word_link = excluded.word_link, pdf_link = excluded.pdf_link;
  return v_id;
end $$;

-- Ask to open one resource, saying why.
create or replace function public.request_resource(p_resource uuid, p_reason text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_me uuid := (select auth.uid());
begin
  if app.my_role() is null or app.my_role() = 'partner' then raise exception 'You do not have permission to do that.'; end if;
  if not exists (select 1 from public.resources r where r.id = p_resource) then raise exception 'That resource no longer exists.'; end if;
  if app.manages_subject(app.resource_subject(p_resource)) then raise exception 'You look after this subject, so you can already open it.'; end if;
  if length(trim(coalesce(p_reason, ''))) < 10 then raise exception 'Say in a sentence why you need this resource.'; end if;
  if exists (select 1 from public.resource_requests q where q.resource_id = p_resource and q.requested_by = v_me and q.status in ('Waiting', 'Approved')) then
    raise exception 'You have already asked for this resource.';
  end if;
  insert into public.resource_requests (resource_id, requested_by, requester_name, reason)
  values (p_resource, v_me, app.my_name(), trim(p_reason)) returning id into v_id;
  return v_id;
end $$;

-- Approve or decline a waiting request.
create or replace function public.decide_resource_request(p_id uuid, p_approve boolean, p_note text)
returns void language plpgsql security definer set search_path = '' as $$
declare q public.resource_requests;
begin
  select * into q from public.resource_requests where id = p_id for update;
  if not found then raise exception 'That request no longer exists.'; end if;
  if not app.manages_subject(app.resource_subject(q.resource_id)) then raise exception 'Only the team that looks after this subject can decide its requests.'; end if;
  if q.status <> 'Waiting' then raise exception 'This request has already been decided.'; end if;
  update public.resource_requests
     set status = case when p_approve then 'Approved' else 'Declined' end,
         decided_by = (select auth.uid()), decided_by_name = app.my_name(), decided_at = now(),
         decision_note = nullif(trim(coalesce(p_note, '')), '')
   where id = p_id;
end $$;

-- Take back access that was approved.
create or replace function public.remove_resource_access(p_id uuid, p_note text)
returns void language plpgsql security definer set search_path = '' as $$
declare q public.resource_requests;
begin
  select * into q from public.resource_requests where id = p_id for update;
  if not found then raise exception 'That request no longer exists.'; end if;
  if not app.manages_subject(app.resource_subject(q.resource_id)) then raise exception 'Only the team that looks after this subject can remove access.'; end if;
  if q.status <> 'Approved' then raise exception 'This person does not have access.'; end if;
  update public.resource_requests
     set status = 'Removed', decided_by = (select auth.uid()), decided_by_name = app.my_name(), decided_at = now(),
         decision_note = nullif(trim(coalesce(p_note, '')), '')
   where id = p_id;
end $$;

-- Withdraw your own request while it is still waiting.
create or replace function public.withdraw_resource_request(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  delete from public.resource_requests where id = p_id and requested_by = (select auth.uid()) and status = 'Waiting';
  if not found then raise exception 'Only a request that is still waiting can be withdrawn.'; end if;
end $$;

-- The subjects the signed-in person looks after (so the page knows where to show Add, Approve and so on).
create or replace function public.my_resource_subjects() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select s.id from public.resource_subjects s where app.my_role() is not null and app.manages_subject(s.id)
$$;
revoke all on function public.my_resource_subjects() from public, anon;
grant execute on function public.my_resource_subjects() to authenticated;

revoke all on public.resource_subjects, public.resources, public.resource_links, public.resource_requests from anon, authenticated;
grant select, insert, update, delete on public.resource_subjects to authenticated;
grant select, delete on public.resources to authenticated;
grant select on public.resource_links, public.resource_requests to authenticated;
revoke all on function public.save_resource(uuid, uuid, text, text, text, text, text), public.request_resource(uuid, text),
  public.decide_resource_request(uuid, boolean, text), public.remove_resource_access(uuid, text), public.withdraw_resource_request(uuid) from public, anon;
grant execute on function public.save_resource(uuid, uuid, text, text, text, text, text), public.request_resource(uuid, text),
  public.decide_resource_request(uuid, boolean, text), public.remove_resource_access(uuid, text), public.withdraw_resource_request(uuid) to authenticated;
grant execute on function app.manages_subject(uuid), app.resource_subject(uuid), app.can_open_resource(uuid), app.clean_link(text) to authenticated;

-- Starting subjects. More are added on the Resources page. Each one still needs its team chosen there.
insert into public.resource_subjects (name, sort)
select v.name, v.sort from (values ('English', 1), ('Maths', 2), ('Science', 3)) as v(name, sort)
where not exists (select 1 from public.resource_subjects);
