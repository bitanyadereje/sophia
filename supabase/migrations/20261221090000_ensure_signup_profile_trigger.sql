-- Every new auth user needs a public.profiles row, created by handle_new_user().
-- No earlier migration attaches that function to auth.users: the trigger was
-- created by hand on the live project. A database built from migrations alone
-- would therefore create users without profiles.
--
-- Create the trigger only if nothing on auth.users already runs
-- handle_new_user(), so the live project does not get a second copy.

do $$
begin
  if not exists (
    select 1
    from pg_trigger t
    join pg_proc p on p.oid = t.tgfoid
    join pg_namespace n on n.oid = p.pronamespace
    where t.tgrelid = 'auth.users'::regclass
      and not t.tgisinternal
      and n.nspname = 'public'
      and p.proname = 'handle_new_user'
  ) then
    create trigger on_auth_user_created
      after insert on auth.users
      for each row execute function public.handle_new_user();
  end if;
end $$;
