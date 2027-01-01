-- Admin moderation for discussions and review comments.
--
-- Admins can read every discussion post (hidden ones included) and hide or
-- unhide a post by setting is_moderated. They cannot rewrite or delete
-- someone else's post: when an admin updates a post they do not own, the
-- only column that may change is is_moderated (plus updated_at).
-- Admins can also delete review comments.

drop policy if exists "Admins can read all discussion posts" on public.discussion_posts;
create policy "Admins can read all discussion posts"
on public.discussion_posts
for select
to authenticated
using (public.is_admin());

drop policy if exists "Admins can moderate discussion posts" on public.discussion_posts;
create policy "Admins can moderate discussion posts"
on public.discussion_posts
for update
to authenticated
using (public.is_admin())
with check (public.is_admin());

drop policy if exists "Admins can delete review comments" on public.review_comments;
create policy "Admins can delete review comments"
on public.review_comments
for delete
to authenticated
using (public.is_admin());

create or replace function public.protect_discussion_post_fields()
returns trigger
language plpgsql
as $$
begin
    if current_user = 'authenticated' then
        if new.author_id is distinct from old.author_id then
            raise exception 'Cannot change post author.';
        end if;

        if new.parent_id is distinct from old.parent_id then
            raise exception 'Cannot change post parent.';
        end if;

        if new.book_id is distinct from old.book_id then
            raise exception 'Cannot change linked book.';
        end if;

        if new.is_moderated is distinct from old.is_moderated
           and not public.is_admin() then
            raise exception 'Cannot change moderation status.';
        end if;

        if old.deleted_at is not null
           and new.deleted_at is distinct from old.deleted_at then
            raise exception 'Cannot modify a deleted post.';
        end if;

        -- An admin acting on someone else's post may only hide or unhide it.
        if old.author_id is distinct from auth.uid()
           and (
               new.title is distinct from old.title
               or new.content is distinct from old.content
               or new.custom_tags is distinct from old.custom_tags
               or new.deleted_at is distinct from old.deleted_at
           ) then
            raise exception 'Only the author can edit or delete this post.';
        end if;
    end if;

    return new;
end;
$$;
