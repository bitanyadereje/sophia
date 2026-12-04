-- 1) Creators can read the books they submitted
drop policy if exists "Creators can read their own books" on public.books;
create policy "Creators can read their own books"
  on public.books for select
  to authenticated
  using (auth.uid() = created_by);

-- 2) A reading path cannot be approved while any of its books is unverified
create or replace function public.require_verified_books_for_approved_path()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $fn$
declare
  blocking text;
begin
  if new.status = 'approved'
     and (tg_op = 'INSERT' or old.status is distinct from 'approved') then
    select string_agg(b.title, ', ' order by b.title)
      into blocking
      from public.reading_path_books rpb
      join public.books b on b.id = rpb.book_id
      where rpb.reading_path_id = new.id
        and b.verification_status <> 'verified';

    if blocking is not null then
      raise exception 'Cannot approve this path. Verify these books first: %', blocking;
    end if;
  end if;
  return new;
end;
$fn$;

drop trigger if exists require_verified_books_for_approved_path on public.reading_paths;
create trigger require_verified_books_for_approved_path
  before insert or update of status on public.reading_paths
  for each row execute function public.require_verified_books_for_approved_path();