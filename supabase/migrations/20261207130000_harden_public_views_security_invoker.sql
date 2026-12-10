-- Keep public read access limited to curated projections.
-- The public views are SECURITY INVOKER, but their narrowly scoped projection
-- functions run as the trusted owner. They return only explicit public fields;
-- missing public wording uses generic text, never reporter-entered fallback.
-- Every SECURITY DEFINER function pins search_path to the empty path and
-- schema-qualifies application objects.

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
      case when i.public_title is null or public.contains_contact_info(i.public_title)\n        then 'Community report' else i.public_title end as title,
      case when i.public_summary is null or public.contains_contact_info(i.public_summary)\n        then 'Public details are unavailable.' else i.public_summary end as summary,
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

create or replace function public.public_source_items_projection()
returns table (
  id uuid,
  platform public.source_platform,
  url text,
  canonical_url text,
  source_name text,
  title text,
  summary text,
  province text,
  district text,
  locality text,
  source_published_at timestamptz,
  published_at timestamptz,
  is_official boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    s.id, s.platform, s.url, s.canonical_url,
    coalesce(r.name, s.source_name), s.title, s.summary,
    s.province, s.district, s.locality, s.source_published_at,
    s.published_at, s.is_official
  from public.source_items s
  left join public.source_registry r on r.id = s.registry_id
  where s.review_status = 'published'::public.review_status;
$$;

create or replace function public.public_incident_sources_projection()
returns table (
  incident_id uuid,
  id uuid,
  platform public.source_platform,
  url text,
  canonical_url text,
  source_name text,
  title text,
  summary text,
  province text,
  district text,
  locality text,
  source_published_at timestamptz,
  published_at timestamptz,
  is_official boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    l.incident_id, s.id, s.platform, s.url, s.canonical_url,
    coalesce(r.name, s.source_name), s.title, s.summary,
    s.province, s.district, s.locality, s.source_published_at,
    s.published_at, s.is_official
  from public.incident_sources l
  join public.incidents i
    on i.id = l.incident_id
   and i.review_status = 'published'::public.review_status
  join public.source_items s
    on s.id = l.source_item_id
   and s.review_status = 'published'::public.review_status
  left join public.source_registry r on r.id = s.registry_id;
$$;

create or replace function public.public_incident_history_projection()
returns table (
  incident_id uuid,
  action text,
  created_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select m.target_id, m.action, m.created_at
  from public.moderation_actions m
  where m.target_type = 'incident'
    and m.action = any (array[
      'approve', 'edit', 'resolve', 'expire', 'corroborate',
      'mark_official_source', 'confirm_official'
    ]::text[])
    and exists (
      select 1
      from public.incidents i
      where i.id = m.target_id
        and i.review_status = 'published'::public.review_status
    );
$$;

revoke all on function public.public_incidents_projection() from public, anon, authenticated;
revoke all on function public.public_source_items_projection() from public, anon, authenticated;
revoke all on function public.public_incident_sources_projection() from public, anon, authenticated;
revoke all on function public.public_incident_history_projection() from public, anon, authenticated;

grant execute on function public.public_incidents_projection() to anon, authenticated, service_role;
grant execute on function public.public_source_items_projection() to anon, authenticated, service_role;
grant execute on function public.public_incident_sources_projection() to anon, authenticated, service_role;
grant execute on function public.public_incident_history_projection() to anon, authenticated, service_role;

create or replace view public.public_incidents
with (security_invoker = true)
as select * from public.public_incidents_projection();

create or replace view public.public_source_items
with (security_invoker = true)
as select * from public.public_source_items_projection();

create or replace view public.public_incident_sources
with (security_invoker = true)
as select * from public.public_incident_sources_projection();

create or replace view public.public_incident_history
with (security_invoker = true)
as select * from public.public_incident_history_projection();

-- Explicitly preserve the API contract: read-only access to the public views.
revoke all on public.public_incidents, public.public_source_items,
  public.public_incident_sources, public.public_incident_history
  from public, anon, authenticated;
grant select on public.public_incidents, public.public_source_items,
  public.public_incident_sources, public.public_incident_history
  to anon, authenticated, service_role;

-- Clear the two pre-existing mutable search_path warnings. Built-in functions
-- remain available from pg_catalog, which PostgreSQL searches implicitly.
alter function public.normalize_text(text) set search_path = '';
alter function public.moderation_actions_append_only() set search_path = '';
