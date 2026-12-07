-- Publish community reports immediately on submission.
-- Reports remain labelled as community reports and existing rate limits and
-- duplicate detection continue to apply. Moderator tools remain available
-- for exceptional follow-up, but are no longer required for publication.

create or replace function public.submit_incident(
  p_user uuid,
  p_category incident_category,
  p_title text,
  p_description text,
  p_province text,
  p_district text,
  p_locality text,
  p_occurred_at timestamptz,
  p_source_url text,
  p_risk_flags text[]
) returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare k text; dup uuid; new_id uuid;
begin
  if p_user is not null and (select count(*) from incidents where submitted_by = p_user and reported_at > now() - interval '1 hour') >= 10 then
    raise exception 'rate_limited';
  end if;
  k := md5(p_category::text || '|' || normalize_text(p_province) || '|' || normalize_text(p_locality) || '|' || normalize_text(p_title));
  if p_user is not null and exists (select 1 from incidents where submitted_by = p_user and dedupe_key = k and reported_at > now() - interval '24 hours') then
    raise exception 'duplicate_submission';
  end if;
  select id into dup from incidents
    where dedupe_key = k and review_status in ('pending', 'published') and reported_at > now() - interval '24 hours'
    order by reported_at limit 1;
  insert into incidents (
    category, title, description, province, district, locality, occurred_at, source_url,
    submitted_by, risk_flags, dedupe_key, possible_duplicate_of, review_status, published_at
  )
  values (
    p_category, p_title, p_description, p_province, p_district, p_locality, p_occurred_at, p_source_url,
    p_user, coalesce(p_risk_flags, '{}'), k, dup, 'published', now()
  )
  returning id into new_id;
  return new_id;
end
$$;

revoke all on function public.submit_incident(
  uuid, incident_category, text, text, text, text, text, timestamptz, text, text[]
) from public, anon, authenticated;
grant execute on function public.submit_incident(
  uuid, incident_category, text, text, text, text, text, timestamptz, text, text[]
) to service_role;
