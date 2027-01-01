-- reply_count on a discussion post counts every visible reply beneath it.
-- It was only adjusted on INSERT and hard DELETE, but replies are removed by
-- soft delete (deleted_at) and hidden by moderation (is_moderated), so counts
-- drifted upward. Adjust the ancestors whenever a reply's visibility changes.
--
-- A reply's own reply_count holds its visible descendants, so hiding it removes
-- 1 + reply_count from every ancestor, and showing it again adds them back.

create or replace function public.sync_discussion_reply_count_on_visibility()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  was_visible boolean := old.deleted_at is null and not old.is_moderated;
  is_visible  boolean := new.deleted_at is null and not new.is_moderated;
  delta integer;
  ancestor uuid;
begin
  if was_visible = is_visible then
    return null;
  end if;

  delta := (1 + coalesce(new.reply_count, 0)) * (case when is_visible then 1 else -1 end);
  ancestor := new.parent_id;
  while ancestor is not null loop
    update discussion_posts set reply_count = greatest(0, reply_count + delta) where id = ancestor;
    select parent_id into ancestor from discussion_posts where id = ancestor;
  end loop;
  return null;
end;
$$;

drop trigger if exists discussion_reply_count_visibility_trigger on public.discussion_posts;
create trigger discussion_reply_count_visibility_trigger
  after update of deleted_at, is_moderated on public.discussion_posts
  for each row
  when (old.parent_id is not null)
  execute function public.sync_discussion_reply_count_on_visibility();
