alter table public.reviews enable row level security;

drop policy if exists "Users can delete their own reviews"      on public.reviews;
drop policy if exists "Users can create their own reviews"      on public.reviews;
drop policy if exists "Restrict unpublished review visibility"  on public.reviews;
drop policy if exists "Reviews are publicly readable"           on public.reviews;
drop policy if exists "Users can update their own reviews"      on public.reviews;
drop policy if exists "Admins can delete reviews"               on public.reviews;

create policy "Reviews are publicly readable"
  on public.reviews for select
  to anon, authenticated
  using (status = 'published' or auth.uid() = user_id);

create policy "Users can create their own reviews"
  on public.reviews for insert
  to authenticated
  with check (auth.uid() = user_id);

create policy "Users can update their own reviews"
  on public.reviews for update
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create policy "Users can delete their own reviews"
  on public.reviews for delete
  to authenticated
  using (auth.uid() = user_id);

create policy "Admins can delete reviews"
  on public.reviews for delete
  to authenticated
  using (public.is_admin());

do $$
begin
  if exists (select 1 from public.reviews where status not in ('draft','published')) then
    raise exception 'reviews contains statuses other than draft/published';
  end if;
end $$;

alter table public.reviews drop constraint if exists reviews_status_check;
alter table public.reviews
  add constraint reviews_status_check check (status in ('draft','published'));