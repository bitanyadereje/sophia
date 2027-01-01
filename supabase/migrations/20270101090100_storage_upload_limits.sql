-- Upload limits for the public image buckets, and the avatars bucket, which
-- was only ever created by hand in the dashboard.
--
-- Without server-side limits anyone holding the public API key could upload
-- files of any size or type (HTML, executables) into a public bucket.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('book-covers', 'book-covers', true, 5242880,
   array['image/jpeg', 'image/png', 'image/webp', 'image/gif']),
  ('avatars', 'avatars', true, 5242880,
   array['image/jpeg', 'image/png', 'image/webp', 'image/gif'])
on conflict (id) do update
set public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

-- Avatars: signed-in users upload and delete only inside their own folder
-- (userId/filename). Anyone can read, since avatars are shown publicly.
drop policy if exists "Users can upload their own avatar" on storage.objects;
create policy "Users can upload their own avatar"
on storage.objects for insert to authenticated
with check (
  bucket_id = 'avatars'
  and (storage.foldername(name))[1] = auth.uid()::text
);

drop policy if exists "Public can read avatars" on storage.objects;
create policy "Public can read avatars"
on storage.objects for select to public
using (bucket_id = 'avatars');

drop policy if exists "Users can delete their own avatar" on storage.objects;
create policy "Users can delete their own avatar"
on storage.objects for delete to authenticated
using (
  bucket_id = 'avatars'
  and (
    (storage.foldername(name))[1] = auth.uid()::text
    -- avatars uploaded before this migration were named userId-timestamp.ext
    or name like auth.uid()::text || '-%'
  )
);
