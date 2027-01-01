-- Supabase no longer allows deleting rows from storage.objects with SQL
-- ("Direct deletion from storage tables is not allowed"), so the old version
-- of this function failed before it reached auth.users and no account could
-- be deleted. The app now removes the user's avatar files through the
-- Storage API first (see deleteOwnAccount in profile.service.ts).

create or replace function public.delete_own_account()
returns void
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  current_uid uuid := auth.uid();
begin
  if current_uid is null then
    raise exception 'Not authenticated';
  end if;

  -- Cascades to public.profiles and the user's own rows. Reviews, comments,
  -- discussion posts and reading paths are kept with their author set to null.
  delete from auth.users
  where id = current_uid;
end;
$$;

revoke all on function public.delete_own_account() from public, anon;
grant execute on function public.delete_own_account() to authenticated;
