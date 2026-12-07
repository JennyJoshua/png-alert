-- Private evidence storage for PNG Alert report submissions.
-- Browser roles receive no Storage object policies. Uploads are performed only by the
-- server-side service client after the report form validates the authenticated reporter.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'report-media',
  'report-media',
  false,
  2097152,
  array['image/jpeg', 'image/png', 'image/webp']::text[]
)
on conflict (id) do update
set name = excluded.name,
    public = false,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

-- Atomically create the incident and its private media metadata after the server
-- has uploaded the object. If this RPC fails, the route removes the staged object.
create or replace function public.submit_incident_with_media(
  p_user uuid,
  p_category incident_category,
  p_title text,
  p_description text,
  p_province text,
  p_district text,
  p_locality text,
  p_occurred_at timestamptz,
  p_source_url text,
  p_risk_flags text[],
  p_storage_path text,
  p_mime_type text,
  p_size_bytes integer
) returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare new_id uuid;
begin
  if p_user is null then raise exception 'login_required'; end if;
  if p_storage_path is null or p_storage_path !~ ('^' || p_user::text || '/[0-9a-f-]+[.](jpg|png|webp)$') then
    raise exception 'invalid_media_path';
  end if;
  if p_mime_type not in ('image/jpeg', 'image/png', 'image/webp')
     or p_size_bytes < 1 or p_size_bytes > 2097152 then
    raise exception 'invalid_media';
  end if;

  new_id := public.submit_incident(
    p_user, p_category, p_title, p_description, p_province, p_district,
    p_locality, p_occurred_at, p_source_url, p_risk_flags
  );

  insert into public.media (incident_id, storage_path, mime_type, size_bytes)
  values (new_id, p_storage_path, p_mime_type, p_size_bytes);

  return new_id;
end;
$$;

revoke all on function public.submit_incident_with_media(
  uuid, incident_category, text, text, text, text, text, timestamptz, text, text[], text, text, integer
) from public, anon, authenticated;
grant execute on function public.submit_incident_with_media(
  uuid, incident_category, text, text, text, text, text, timestamptz, text, text[], text, text, integer
) to service_role;
