-- Make report photos publicly retrievable and expose only media attached to published reports.
-- Uploads remain server-side through the service role; public bucket access is read-only.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('report-media', 'report-media', true, 2097152, array['image/jpeg', 'image/png', 'image/webp']::text[])
on conflict (id) do update
set name = excluded.name,
    public = true,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

create or replace view public_incident_media as
select m.incident_id, m.storage_path, m.mime_type, m.size_bytes, m.created_at
from media m
join incidents i on i.id = m.incident_id
where i.review_status = 'published';

grant select on public_incident_media to anon, authenticated;
