-- =====================================================================
-- 030: a request for a resource needs a reason, but a few words are
-- enough (it used to need a full sentence). Run after 029. Safe to re-run.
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
