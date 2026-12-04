do $$
begin
  if exists (select 1 from public.profiles where role not in ('reader','admin')) then
    raise exception 'profiles contains roles other than reader/admin; extend the CHECK list first';
  end if;
end $$;

alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles
  add constraint profiles_role_check check (role in ('reader','admin'));

drop policy if exists "Admins can update profile roles" on public.profiles;

drop policy if exists "Users can create their own profile" on public.profiles;
create policy "Users can create their own profile"
  on public.profiles for insert
  to authenticated
  with check (auth.uid() = id and role = 'reader');

create or replace function public.prevent_profile_role_escalation()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $fn$
begin
  if new.role is distinct from old.role then
    if auth.uid() is not null
       and coalesce(current_setting('app.role_change_ok', true), '') <> 'on' then
      raise exception 'Roles can only be changed with set_user_role()';
    end if;

    if old.role = 'admin' and new.role <> 'admin' then
      perform 1 from public.profiles
        where role = 'admin' and id <> old.id
        for update;
      if not found then
        raise exception 'Cannot remove the last admin';
      end if;
    end if;
  end if;
  return new;
end;
$fn$;

create or replace function public.set_user_role(target_id uuid, new_role text)
returns void
language plpgsql
security definer
set search_path to 'public'
as $fn$
declare
  affected integer;
begin
  if auth.uid() is null or not public.is_admin() then
    raise exception 'Only admins can change roles';
  end if;
  if new_role not in ('reader','admin') then
    raise exception 'Invalid role: %', new_role;
  end if;

  perform set_config('app.role_change_ok', 'on', true);
  update public.profiles set role = new_role where id = target_id;
  get diagnostics affected = row_count;
  perform set_config('app.role_change_ok', 'off', true);

  if affected = 0 then
    raise exception 'User not found';
  end if;
end;
$fn$;

revoke execute on function public.set_user_role(uuid, text) from public, anon;
grant  execute on function public.set_user_role(uuid, text) to authenticated;

create or replace function public.prevent_last_admin_delete()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $fn$
begin
  if old.role = 'admin' then
    perform 1 from public.profiles
      where role = 'admin' and id <> old.id
      for update;
    if not found then
      raise exception 'Cannot delete the last admin account';
    end if;
  end if;
  return old;
end;
$fn$;

drop trigger if exists prevent_last_admin_delete on public.profiles;
create trigger prevent_last_admin_delete
  before delete on public.profiles
  for each row execute function public.prevent_last_admin_delete();