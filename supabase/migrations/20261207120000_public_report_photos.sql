-- Publish report photos publicly while preserving server-side-only uploads.
-- The public media view uses SECURITY INVOKER and an RLS policy tied to
-- public_incidents, so only media attached to published reports is exposed.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('report-media', 'report-media', true, 2097152, array['image/jpeg', 'image/png', 'image/webp']::text[])
on conflict (id) do update
set name = excluded.name,
    public = true,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists media_read_published_incidents on public.media;
create policy media_read_published_incidents
on public.media
for select
to anon, authenticated
using (
  exists (
    select 1
    from public.public_incidents pi
    where pi.id = media.incident_id
  )
);

grant select on public.media to anon, authenticated;

create or replace view public.public_incident_media
with (security_invoker = true)
as
select m.incident_id, m.storage_path, m.mime_type, m.size_bytes, m.created_at
from public.media m
join public.public_incidents pi on pi.id = m.incident_id;

grant select on public.public_incident_media to anon, authenticated;
