-- Book status rules: verified-only visibility, admin delete of non-verified books,
-- discussion thread created on verification. Runs in one transaction.

begin;

drop policy if exists "Authenticated users can insert books" on books;

drop policy if exists "Verified books are publicly readable" on books;
create policy "Verified books are publicly readable"
on books for select
using (verification_status = 'verified');

drop policy if exists "Admins can manage all books" on books;
drop policy if exists "Admins read books" on books;
drop policy if exists "Admins insert books" on books;
drop policy if exists "Admins update books" on books;
drop policy if exists "Admins delete non-verified books" on books;

create policy "Admins read books" on books for select
  using (is_admin());

create policy "Admins insert books" on books for insert
  with check (is_admin());

create policy "Admins update books" on books for update
  using (is_admin()) with check (is_admin());

create policy "Admins delete non-verified books" on books for delete
  using (is_admin() and verification_status <> 'verified');

drop policy if exists "Creators can delete their unverified books" on books;

drop policy if exists "Visible discussion posts are readable" on discussion_posts;
create policy "Visible discussion posts are readable"
on discussion_posts for select
using (
  ((is_moderated = false) or (auth.uid() = author_id))
  and (
    book_id is null
    or exists (select 1 from books b where b.id = discussion_posts.book_id)
  )
);

do $$
declare c text;
begin
  for c in
    select conname from pg_constraint
    where conrelid = 'public.discussion_posts'::regclass
      and contype = 'f'
      and confrelid in ('public.books'::regclass, 'public.discussion_posts'::regclass)
  loop
    execute format('alter table public.discussion_posts drop constraint %I', c);
  end loop;

  alter table public.discussion_posts
    add constraint discussion_posts_book_id_fkey
    foreign key (book_id) references public.books(id) on delete cascade;

  -- assumes parent_id references discussion_posts(id)
  alter table public.discussion_posts
    add constraint discussion_posts_parent_id_fkey
    foreign key (parent_id) references public.discussion_posts(id) on delete cascade;
end $$;

-- drops existing triggers on books that insert into discussion_posts
do $$
declare t text;
begin
  for t in
    select tg.tgname
    from pg_trigger tg
    join pg_proc p on p.oid = tg.tgfoid
    where tg.tgrelid = 'public.books'::regclass
      and not tg.tgisinternal
      and p.prosrc ilike '%discussion_posts%'
  loop
    execute format('drop trigger %I on public.books', t);
  end loop;
end $$;

-- ADJUST: insert columns (book_id, author_id, content) are guessed
create or replace function create_thread_on_verify()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.verification_status = 'verified'
     and (tg_op = 'INSERT' or old.verification_status is distinct from 'verified')
     and not exists (
       select 1 from discussion_posts
       where book_id = new.id and parent_id is null
     )
  then
    insert into discussion_posts (book_id, author_id, content)
    values (new.id, coalesce(new.created_by, auth.uid()), 'Discussion for ' || new.title);
  end if;
  return new;
end $$;

create trigger books_create_thread
after insert or update of verification_status on books
for each row execute function create_thread_on_verify();

insert into discussion_posts (book_id, author_id, content)
select b.id, b.created_by, 'Discussion for ' || b.title
from books b
where b.verification_status = 'verified'
  and not exists (
    select 1 from discussion_posts d
    where d.book_id = b.id and d.parent_id is null
  );

commit;