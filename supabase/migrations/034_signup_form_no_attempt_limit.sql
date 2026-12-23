-- =====================================================================
-- 034: the volunteer sign-up form has no limit on attempts. Run after 033.
-- Safe to re-run.
--
-- 1. One email address could send the form only twice a day; a third try
--    was refused. That limit is gone. Sending again replaces that
--    person's earlier form if nobody has dealt with it yet, so there are
--    no duplicates to clean up.
-- 2. The hidden anti-bot field was called "website". Some browsers and
--    password managers fill such a field in by themselves, and those
--    forms were thrown away without a word. The field has a new name
--    that nothing fills in automatically.
-- The limit of 60 forms an hour for the whole form stays (it stops floods).
-- =====================================================================

create or replace function public.submit_volunteer_application(p jsonb) returns text
language plpgsql security definer set search_path = '' as $$
declare
  f jsonb := coalesce(p, '{}'::jsonb);
  t text;
  nm text := left(trim(coalesce(f ->> 'full_name', '')), 120);
  em text := lower(left(trim(coalesce(f ->> 'email', '')), 200));
  ph text := left(trim(coalesce(f ->> 'phone', '')), 30);
  dob date;
begin
  -- a hidden field people never see: bots fill it in. Pretend all is well.
  -- (It used to be called "website", which some browsers fill in by themselves, so real forms were lost.)
  if coalesce(trim(f ->> 'pef_leave_empty'), '') <> '' then return 'ok'; end if;
  if length(nm) < 2 then raise exception 'Please enter your full name.'; end if;
  if em !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'Please enter a valid email address.'; end if;
  if regexp_replace(ph, '[^0-9]', '', 'g') !~ '^[0-9]{7,15}$' then raise exception 'Please enter a valid phone number.'; end if;
  if coalesce((f ->> 'consent')::boolean, false) is not true then raise exception 'Please tick the box to agree before sending.'; end if;
  begin dob := (f ->> 'date_of_birth')::date; exception when others then dob := null; end;
  if dob is null or dob > current_date - interval '13 years' or dob < current_date - interval '100 years' then
    raise exception 'Please enter your date of birth.';
  end if;
  if length(trim(coalesce(f ->> 'location', ''))) < 2 then raise exception 'Please enter your city and state.'; end if;
  if length(trim(coalesce(f ->> 'emergency_name', ''))) < 2 or regexp_replace(coalesce(f ->> 'emergency_phone', ''), '[^0-9]', '', 'g') !~ '^[0-9]{7,15}$' then
    raise exception 'Please give an emergency contact name and phone number.';
  end if;
  t := f ->> 'gender';
  if t is not null and t <> '' and t not in ('Male', 'Female', 'Other') then raise exception 'Please choose a gender from the list.'; end if;

  -- The same person can send the form as often as they like. A form of theirs that nobody has
  -- dealt with yet is replaced by the new one, so the list never fills up with copies.
  delete from public.volunteer_applications a where lower(a.email) = em and a.status = 'New';
  if (select count(*) from public.volunteer_applications a where a.created_at > now() - interval '1 hour') >= 60 then
    raise exception 'Too many forms are coming in right now. Please try again in an hour.';
  end if;

  insert into public.volunteer_applications (full_name, email, phone, gender, date_of_birth, location, education, occupation, company,
         volunteer_type, subject_pref, class_pref, languages, availability, hours_per_week, heard_from,
         referred_by, past_volunteering, social_media, emergency_name, emergency_phone, motivation, consent)
  values (nm, em, ph, nullif(t, ''), dob,
          nullif(left(trim(f ->> 'location'), 200), ''), nullif(left(trim(f ->> 'education'), 200), ''),
          nullif(left(trim(f ->> 'occupation'), 200), ''), nullif(left(trim(f ->> 'company'), 200), ''),
          nullif(left(trim(f ->> 'volunteer_type'), 200), ''), nullif(left(trim(f ->> 'subject_pref'), 200), ''),
          nullif(left(trim(f ->> 'class_pref'), 200), ''), nullif(left(trim(f ->> 'languages'), 200), ''),
          nullif(left(trim(f ->> 'availability'), 500), ''), nullif(left(trim(f ->> 'hours_per_week'), 50), ''),
          nullif(left(trim(f ->> 'heard_from'), 200), ''),
          nullif(left(trim(f ->> 'referred_by'), 200), ''), nullif(left(trim(f ->> 'past_volunteering'), 1000), ''),
          nullif(left(trim(f ->> 'social_media'), 300), ''), left(trim(f ->> 'emergency_name'), 120), left(trim(f ->> 'emergency_phone'), 30),
          nullif(left(trim(f ->> 'motivation'), 2000), ''), true);
  return 'ok';
end $$;
