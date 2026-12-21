-- Profiles are publicly readable, so a username built from an email address
-- ("jane.doe@gmail.com" -> "jane_doe_3f2a9c") publishes part of that address.
-- Migration 20261203104127 removed this; 20261209075905 brought it back.
--
-- From now on usernames come from the display name (already public) plus a
-- short id code, e.g. "beatrice_moreau_3f2a9c1e". The display name no longer
-- falls back to the email either. Usernames cannot be edited in the app, so
-- existing usernames that were generated from the user's email are replaced.

create or replace function public.username_from_name(display_name text, user_id uuid)
returns text
language sql
immutable
set search_path to 'public'
as $$
  select left(
           coalesce(
             nullif(trim(both '_' from regexp_replace(lower(coalesce(display_name, '')), '[^a-z0-9_]+', '_', 'g')), ''),
             'reader'
           ),
           21
         )
         || '_' || substr(replace(user_id::text, '-', ''), 1, 8);
$$;

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  resolved_name text;
  resolved_avatar text;
begin
  resolved_name := coalesce(
    nullif(trim(new.raw_user_meta_data ->> 'name'), ''),
    nullif(trim(new.raw_user_meta_data ->> 'full_name'), ''),
    'New Reader'
  );

  resolved_avatar := coalesce(
    nullif(trim(new.raw_user_meta_data ->> 'avatar_url'), ''),
    nullif(trim(new.raw_user_meta_data ->> 'picture'), '')
  );

  insert into public.profiles (id, username, name, avatar_url)
  values (new.id, public.username_from_name(resolved_name, new.id), resolved_name, resolved_avatar)
  on conflict (id) do nothing;

  return new;
end;
$$;

-- Replace usernames that start with the user's own email-derived handle.
update public.profiles p
set username = public.username_from_name(p.name, p.id)
from auth.users u
where u.id = p.id
  and length(trim(both '_' from regexp_replace(lower(split_part(coalesce(u.email, ''), '@', 1)), '[^a-z0-9_]+', '_', 'g'))) > 0
  and starts_with(
        p.username,
        left(trim(both '_' from regexp_replace(lower(split_part(coalesce(u.email, ''), '@', 1)), '[^a-z0-9_]+', '_', 'g')), 21)
      );
