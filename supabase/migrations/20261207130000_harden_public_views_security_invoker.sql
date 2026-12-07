-- Replace SECURITY DEFINER public views with SECURITY INVOKER.
-- Preserve public feed behaviour using narrowly scoped anon SELECT grants and
-- RLS policies that expose only published content and explicitly public fields.

-- Column-level grants prevent the anon role from reading private submission,
-- moderation, attribution, and internal metadata directly from base tables.
grant select (
  id, category, title, description, province, district, locality, occurred_at,
  source_url, reported_at, published_at, last_confirmed_at, corroborated,
  authority, authority_name, authority_source_url, authority_confirmed_at,
  lifecycle, resolved_at, valid_until, review_status, public_title, public_summary
) on public.incidents to anon;

grant select (category, freshness_hours)
  on public.category_settings to anon;

grant select (incident_id, kind)
  on public.confirmations to anon;

grant select (
  id, platform, url, canonical_url, registry_id, source_name, title, summary,
  province, district, locality, source_published_at, published_at, is_official,
  review_status
) on public.source_items to anon;

grant select (id, name)
  on public.source_registry to anon;

grant select (incident_id, source_item_id)
  on public.incident_sources to anon;

grant select (target_id, target_type, action, created_at)
  on public.moderation_actions to anon;

-- Public feed rows only; existing owner-only policies remain in place.
create policy anon_published_incidents
  on public.incidents for select to anon
  using (review_status = 'published');

create policy anon_public_category_settings
  on public.category_settings for select to anon
  using (true);

create policy anon_confirmations_for_published_incidents
  on public.confirmations for select to anon
  using (
    exists (
      select 1 from public.incidents i
      where i.id = confirmations.incident_id
        and i.review_status = 'published'
    )
  );

create policy anon_published_source_items
  on public.source_items for select to anon
  using (review_status = 'published');

create policy anon_registry_for_published_sources
  on public.source_registry for select to anon
  using (
    exists (
      select 1 from public.source_items s
      where s.registry_id = source_registry.id
        and s.review_status = 'published'
    )
  );

create policy anon_links_for_published_content
  on public.incident_sources for select to anon
  using (
    exists (
      select 1 from public.incidents i
      where i.id = incident_sources.incident_id
        and i.review_status = 'published'
    )
    and exists (
      select 1 from public.source_items s
      where s.id = incident_sources.source_item_id
        and s.review_status = 'published'
    )
  );

create policy anon_public_incident_history
  on public.moderation_actions for select to anon
  using (
    target_type = 'incident'
    and action = any (array[
      'approve', 'edit', 'resolve', 'expire', 'corroborate',
      'mark_official_source', 'confirm_official'
    ])
    and exists (
      select 1 from public.incidents i
      where i.id = moderation_actions.target_id
        and i.review_status = 'published'
    )
  );

alter view public.public_incidents
  set (security_invoker = true);

alter view public.public_source_items
  set (security_invoker = true);

alter view public.public_incident_sources
  set (security_invoker = true);

alter view public.public_incident_history
  set (security_invoker = true);
