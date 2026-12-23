-- =====================================================================
-- 030: two changes to resources. Run after 029. Safe to re-run.
--
-- 1. A request needs a reason, but a few words are enough (it used to
--    need a full sentence).
-- 2. The people who look after a subject can give someone a resource
--    without that person asking first.
-- =====================================================================

alter table public.resource_requests drop constraint if exists resource_requests_reason_check;
alter table public.resource_requests add constraint resource_requests_reason_check check (length(trim(reason)) >= 3);

-- Ask to open one resource, saying why.
create or replace function public.request_resource(p_resource uuid, p_reason text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_me uuid := (select auth.uid());
begin
  if app.my_role() is null or app.my_role() = 'partner' then raise exception 'You do not have permission to do that.'; end if;
  if not exists (select 1 from public.resources r where r.id = p_resource) then raise exception 'That resource no longer exists.'; end if;
  if app.manages_subject(app.resource_subject(p_resource)) then raise exception 'You look after this subject, so you can already open it.'; end if;
  if length(trim(coalesce(p_reason, ''))) < 3 then raise exception 'Say why you need this resource. A few words are enough.'; end if;
  if exists (select 1 from public.resource_requests q where q.resource_id = p_resource and q.requested_by = v_me and q.status in ('Waiting', 'Approved')) then
    raise exception 'You have already asked for this resource.';
  end if;
  insert into public.resource_requests (resource_id, requested_by, requester_name, reason)
  values (p_resource, v_me, app.my_name(), trim(p_reason)) returning id into v_id;
  return v_id;
end $$;

-- The people a resource can be given to: every active login except partners.
-- Only for someone who looks after at least one subject.
create or replace function public.resource_people() returns table (id uuid, name text, code text)
language sql stable security definer set search_path = '' as $$
  select p.id, coalesce(nullif(trim(p.full_name), ''), split_part(p.email, '@', 1)), p.code
    from public.profiles p
   where p.active and p.role is not null and p.role <> 'partner'
     and app.my_role() is not null
     and exists (select 1 from public.resource_subjects s where app.manages_subject(s.id))
   order by 2
$$;

-- Give one person one resource without a request. If they had asked already, that request is approved.
create or replace function public.give_resource(p_resource uuid, p_person uuid, p_note text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_name text;
  q public.resource_requests;
  v_id uuid;
begin
  if not exists (select 1 from public.resources r where r.id = p_resource) then raise exception 'That resource no longer exists.'; end if;
  if not app.manages_subject(app.resource_subject(p_resource)) then raise exception 'Only the team that looks after this subject can give its resources.'; end if;
  select coalesce(nullif(trim(p.full_name), ''), split_part(p.email, '@', 1)) into v_name
    from public.profiles p where p.id = p_person and p.active and p.role is not null and p.role <> 'partner';
  if not found then raise exception 'Resources can only be given to someone with an active login, and not to partners.'; end if;
  select * into q from public.resource_requests
   where resource_id = p_resource and requested_by = p_person and status in ('Waiting', 'Approved') for update;
  if found and q.status = 'Approved' then raise exception 'This person already has access.'; end if;
  if found then
    update public.resource_requests
       set status = 'Approved', decided_by = (select auth.uid()), decided_by_name = app.my_name(), decided_at = now(),
           decision_note = nullif(trim(coalesce(p_note, '')), '')
     where id = q.id;
    return q.id;
  end if;
  insert into public.resource_requests (resource_id, requested_by, requester_name, reason, status, decided_by, decided_by_name, decided_at, decision_note)
  values (p_resource, p_person, v_name, 'Given without a request', 'Approved', (select auth.uid()), app.my_name(), now(), nullif(trim(coalesce(p_note, '')), ''))
  returning id into v_id;
  return v_id;
end $$;

revoke all on function public.resource_people(), public.give_resource(uuid, uuid, text) from public, anon;
grant execute on function public.resource_people(), public.give_resource(uuid, uuid, text) to authenticated;
