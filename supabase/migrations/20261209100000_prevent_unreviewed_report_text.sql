-- Prevent raw report submissions from being used as public display text.
-- Auto-published community reports carry explicit public fields. Historical
-- rows with missing/unsafe public copy receive generic, non-identifying wording.

update public.incidents
set public_title = case
      when public_title is null or public.contains_contact_info(public_title)
        then 'Community report'
      else public_title
    end,
    public_summary = case
      when public_summary is null or public.contains_contact_info(public_summary)
        then 'Public details are unavailable.'
      else public_summary
    end
where review_status = 'published'
  and (
    public_title is null
    or public_summary is null
    or public.contains_contact_info(public_title)
    or public.contains_contact_info(public_summary)
  );

create or replace function public.require_safe_public_incident_text()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.review_status = 'published' and (
    new.public_title is null
    or new.public_summary is null
    or public.contains_contact_info(new.public_title)
    or public.contains_contact_info(new.public_summary)
  ) then
    raise exception 'public_wording_required';
  end if;
  return new;
end;
$$;

drop trigger if exists incidents_require_safe_public_text on public.incidents;
create trigger incidents_require_safe_public_text
before insert or update of review_status, public_title, public_summary
on public.incidents
for each row execute function public.require_safe_public_incident_text();
revoke all on function public.require_safe_public_incident_text() from public, anon, authenticated;

-- Keep immediate community publication. Only the explicit public projection
-- fields are exposed, and contact details are rejected before insertion.
create or replace function public.submit_incident(
  p_user uuid,
  p_category public.incident_category,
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
set search_path = ''
as $$
declare k text; dup uuid; new_id uuid;
begin
  if public.contains_contact_info(p_title) or public.contains_contact_info(p_description) then
    raise exception 'contact_info_not_allowed';
  end if;
  if p_user is not null and (select count(*) from public.incidents where submitted_by = p_user and reported_at > pg_catalog.now() - interval '1 hour') >= 10 then
    raise exception 'rate_limited';
  end if;
  k := pg_catalog.md5(p_category::text || '|' || public.normalize_text(p_province) || '|' || public.normalize_text(p_locality) || '|' || public.normalize_text(p_title));
  if p_user is not null and exists (
    select 1 from public.incidents
    where submitted_by = p_user and dedupe_key = k and reported_at > pg_catalog.now() - interval '24 hours'
  ) then
    raise exception 'duplicate_submission';
  end if;
  select id into dup from public.incidents
    where dedupe_key = k and review_status in ('pending', 'published') and reported_at > pg_catalog.now() - interval '24 hours'
    order by reported_at limit 1;
  insert into public.incidents (
    category, title, description, province, district, locality, occurred_at, source_url,
    submitted_by, risk_flags, dedupe_key, possible_duplicate_of,
    review_status, published_at, public_title, public_summary
  )
  values (
    p_category, p_title, p_description, p_province, p_district, p_locality, p_occurred_at, p_source_url,
    p_user, coalesce(p_risk_flags, '{}'), k, dup,
    'published', pg_catalog.now(), p_title, p_description
  )
  returning id into new_id;
  return new_id;
end
$$;

-- This RPC is called only by the trusted server-side service client. In
-- particular, browser roles cannot choose another reporter's p_user UUID.
revoke all on function public.submit_incident(
  uuid, public.incident_category, text, text, text, text, text, timestamptz, text, text[]
) from public, anon, authenticated;
grant execute on function public.submit_incident(
  uuid, public.incident_category, text, text, text, text, text, timestamptz, text, text[]
) to service_role;

-- The media wrapper is also SECURITY DEFINER. Keep its search path empty;
-- all application objects in its body are already schema-qualified.
alter function public.submit_incident_with_media(
  uuid, public.incident_category, text, text, text, text, text,
  timestamptz, text, text[], text, text, integer
) set search_path = '';

-- Never fall back to raw reporter-entered fields, including for legacy rows.
create or replace function public.public_incidents_projection()
returns table (
  id uuid,
  category public.incident_category,
  title text,
  summary text,
  province text,
  district text,
  locality text,
  occurred_at timestamptz,
  source_url text,
  reported_at timestamptz,
  published_at timestamptz,
  last_confirmed_at timestamptz,
  corroborated boolean,
  authority public.authority_status,
  authority_name text,
  authority_source_url text,
  authority_confirmed_at timestamptz,
  lifecycle public.lifecycle_status,
  resolved_at timestamptz,
  valid_until timestamptz,
  freshness_hours integer,
  confirm_count integer,
  dispute_count integer,
  is_stale boolean,
  is_current boolean,
  trust_label text
)
language sql
stable
security definer
set search_path = ''
as $$
  with published as (
    select
      i.id,
      i.category,
      coalesce(i.public_title, 'Community report') as title,
      coalesce(i.public_summary, 'Public details are unavailable.') as summary,
      i.province,
      i.district,
      i.locality,
      i.occurred_at,
      i.source_url,
      i.reported_at,
      i.published_at,
      i.last_confirmed_at,
      i.corroborated,
      i.authority,
      i.authority_name,
      i.authority_source_url,
      i.authority_confirmed_at,
      i.lifecycle,
      i.resolved_at,
      i.valid_until,
      cs.freshness_hours,
      (select count(*)::integer from public.confirmations c
        where c.incident_id = i.id and c.kind = 'confirm'::public.confirmation_kind) as confirm_count,
      (select count(*)::integer from public.confirmations c
        where c.incident_id = i.id and c.kind = 'dispute'::public.confirmation_kind) as dispute_count,
      (
        i.lifecycle = 'active'::public.lifecycle_status
        and (
          (i.valid_until is not null and i.valid_until < pg_catalog.now())
          or (
            i.valid_until is null
            and cs.freshness_hours is not null
            and pg_catalog.now() > (
              greatest(i.reported_at, coalesce(i.last_confirmed_at, i.reported_at))
              + pg_catalog.make_interval(hours => cs.freshness_hours)
            )
          )
        )
      ) as is_stale
    from public.incidents i
    join public.category_settings cs on cs.category = i.category
    where i.review_status = 'published'::public.review_status
  )
  select
    p.id, p.category, p.title, p.summary, p.province, p.district, p.locality,
    p.occurred_at, p.source_url, p.reported_at, p.published_at, p.last_confirmed_at,
    p.corroborated, p.authority, p.authority_name, p.authority_source_url,
    p.authority_confirmed_at, p.lifecycle, p.resolved_at, p.valid_until,
    p.freshness_hours, p.confirm_count, p.dispute_count, p.is_stale,
    (
      not p.is_stale
      and p.lifecycle = 'active'::public.lifecycle_status
      and (p.freshness_hours is not null or (p.valid_until is not null and p.valid_until > pg_catalog.now()))
    ) as is_current,
    case
      when p.lifecycle = 'resolved'::public.lifecycle_status then 'resolved'
      when p.lifecycle = 'expired'::public.lifecycle_status or p.is_stale then 'stale'
      when p.authority = 'officially_confirmed'::public.authority_status then 'officially_confirmed'
      when p.authority = 'official_source'::public.authority_status then 'official_source'
      when p.corroborated then 'corroborated'
      else 'community_report'
    end as trust_label
  from published p;
$$;
