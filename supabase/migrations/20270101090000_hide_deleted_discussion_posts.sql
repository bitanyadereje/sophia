-- Deleted discussion posts were still readable through the API: the read
-- policy only looked at is_moderated. A soft-deleted post is now visible only
-- to its author (the delete request reads its own row back) and to admins
-- (through "Admins can read all discussion posts").

drop policy if exists "Visible discussion posts are readable" on public.discussion_posts;
create policy "Visible discussion posts are readable"
on public.discussion_posts
for select
using (
  (
    (is_moderated = false and deleted_at is null)
    or auth.uid() = author_id
  )
  and (
    book_id is null
    or exists (select 1 from public.books b where b.id = discussion_posts.book_id)
  )
);

-- Tags follow the same rule as their post.
drop policy if exists "Tags on visible discussion posts are readable" on public.discussion_post_tags;
create policy "Tags on visible discussion posts are readable"
on public.discussion_post_tags
for select
to anon, authenticated
using (
  exists (
    select 1
    from public.discussion_posts as p
    where p.id = post_id
      and (
        (p.is_moderated = false and p.deleted_at is null)
        or p.author_id = auth.uid()
      )
  )
);
