-- A) Creators may delete their own UNVERIFIED books (admins already can).
--    Remove this block if only admins should delete.
drop policy if exists "Creators can delete their unverified books" on public.books;
create policy "Creators can delete their unverified books"
  on public.books for delete
  to authenticated
  using (auth.uid() = created_by and verification_status = 'unverified');

-- B) Keep approved reading paths clean after approval.
--    B1: no unverified book can be added to an approved path.
create or replace function public.guard_approved_path_books()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $fn$
begin
  if exists (select 1 from public.reading_paths rp
             where rp.id = new.reading_path_id and rp.status = 'approved')
     and exists (select 1 from public.books b
                 where b.id = new.book_id and b.verification_status <> 'verified') then
    raise exception 'Cannot add an unverified book to an approved reading path';
  end if;
  return new;
end;
$fn$;

drop trigger if exists guard_approved_path_books on public.reading_path_books;
create trigger guard_approved_path_books
  before insert or update of book_id, reading_path_id on public.reading_path_books
  for each row execute function public.guard_approved_path_books();

--    B2: a verified book can't lose its verification while in an approved path.
create or replace function public.guard_unverify_book_in_approved_path()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $fn$
begin
  if old.verification_status = 'verified'
     and new.verification_status <> 'verified'
     and exists (
       select 1 from public.reading_path_books rpb
       join public.reading_paths rp on rp.id = rpb.reading_path_id
       where rpb.book_id = new.id and rp.status = 'approved') then
    raise exception 'This book is in an approved reading path. Remove it from the path first';
  end if;
  return new;
end;
$fn$;

drop trigger if exists guard_unverify_book_in_approved_path on public.books;
create trigger guard_unverify_book_in_approved_path
  before update of verification_status on public.books
  for each row execute function public.guard_unverify_book_in_approved_path();

-- C) Signup: one profile trigger instead of two (the second never did anything,
--    and it built usernames from email addresses).
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $fn$
begin
  insert into public.profiles (id, username, name, avatar_url)
  values (
    new.id,
    'user_' || substr(new.id::text, 1, 8),
    coalesce(new.raw_user_meta_data->>'name', 'New Reader'),
    new.raw_user_meta_data->>'avatar_url'
  )
  on conflict (id) do nothing;
  return new;
end;
$fn$;

drop trigger if exists on_auth_user_created_profile on auth.users;
drop function if exists public.handle_new_auth_user_profile();

-- D) Account deletion must not fail just because avatar cleanup is blocked.
create or replace function public.delete_own_account()
returns void
language plpgsql
security definer
set search_path to 'public', 'auth'
as $fn$
declare
  current_uid uuid := auth.uid();
begin
  if current_uid is null then
    raise exception 'Not authenticated';
  end if;

  begin
    delete from storage.objects
    where bucket_id = 'avatars'
      and (name like current_uid::text || '-%' or name like current_uid::text || '/%');
  exception when others then
    raise warning 'Avatar cleanup skipped: %', sqlerrm;
  end;

  -- Cascades / SET NULL handled by foreign keys; the last admin is protected
  -- by the prevent_last_admin_delete trigger.
  delete from auth.users where id = current_uid;
end;
$fn$;