begin;

alter table public.reviews         alter column user_id    drop not null;
alter table public.review_comments alter column user_id    drop not null;
alter table public.reading_paths   alter column creator_id drop not null;

alter table public.library_books drop constraint library_books_user_id_fkey,
  add constraint library_books_user_id_fkey foreign key (user_id) references public.profiles(id) on delete cascade;
alter table public.notes drop constraint notes_user_id_fkey,
  add constraint notes_user_id_fkey foreign key (user_id) references public.profiles(id) on delete cascade;
alter table public.saved_paths drop constraint saved_paths_user_id_fkey,
  add constraint saved_paths_user_id_fkey foreign key (user_id) references public.profiles(id) on delete cascade;
alter table public.saved_reviews drop constraint saved_reviews_user_id_fkey,
  add constraint saved_reviews_user_id_fkey foreign key (user_id) references public.profiles(id) on delete cascade;
alter table public.saved_posts drop constraint saved_posts_user_id_fkey,
  add constraint saved_posts_user_id_fkey foreign key (user_id) references public.profiles(id) on delete cascade;
alter table public.review_likes drop constraint review_likes_user_id_fkey,
  add constraint review_likes_user_id_fkey foreign key (user_id) references public.profiles(id) on delete cascade;
alter table public.reviews drop constraint reviews_user_id_fkey,
  add constraint reviews_user_id_fkey foreign key (user_id) references public.profiles(id) on delete set null;
alter table public.review_comments drop constraint review_comments_user_id_fkey,
  add constraint review_comments_user_id_fkey foreign key (user_id) references public.profiles(id) on delete set null;
alter table public.reading_paths drop constraint reading_paths_creator_id_fkey,
  add constraint reading_paths_creator_id_fkey foreign key (creator_id) references public.profiles(id) on delete set null;
alter table public.reading_paths drop constraint reading_paths_reviewed_by_fkey,
  add constraint reading_paths_reviewed_by_fkey foreign key (reviewed_by) references public.profiles(id) on delete set null;

alter table public.book_tags drop constraint book_tags_book_id_fkey,
  add constraint book_tags_book_id_fkey foreign key (book_id) references public.books(id) on delete cascade;
alter table public.book_traditions drop constraint book_traditions_book_id_fkey,
  add constraint book_traditions_book_id_fkey foreign key (book_id) references public.books(id) on delete cascade;
alter table public.reading_path_books drop constraint reading_path_books_book_id_fkey,
  add constraint reading_path_books_book_id_fkey foreign key (book_id) references public.books(id) on delete cascade;
alter table public.reviews drop constraint reviews_book_id_fkey,
  add constraint reviews_book_id_fkey foreign key (book_id) references public.books(id) on delete cascade;
alter table public.notes drop constraint notes_book_id_fkey,
  add constraint notes_book_id_fkey foreign key (book_id) references public.books(id) on delete cascade;
alter table public.library_books drop constraint library_books_book_id_fkey,
  add constraint library_books_book_id_fkey foreign key (book_id) references public.books(id) on delete cascade;

alter table public.review_comments drop constraint review_comments_review_id_fkey,
  add constraint review_comments_review_id_fkey foreign key (review_id) references public.reviews(id) on delete cascade;
alter table public.review_likes drop constraint review_likes_review_id_fkey,
  add constraint review_likes_review_id_fkey foreign key (review_id) references public.reviews(id) on delete cascade;
alter table public.saved_reviews drop constraint saved_reviews_review_id_fkey,
  add constraint saved_reviews_review_id_fkey foreign key (review_id) references public.reviews(id) on delete cascade;

alter table public.reading_path_books drop constraint reading_path_books_reading_path_id_fkey,
  add constraint reading_path_books_reading_path_id_fkey foreign key (reading_path_id) references public.reading_paths(id) on delete cascade;
alter table public.saved_paths drop constraint saved_paths_path_id_fkey,
  add constraint saved_paths_path_id_fkey foreign key (path_id) references public.reading_paths(id) on delete cascade;

alter table public.saved_posts drop constraint saved_posts_post_id_fkey,
  add constraint saved_posts_post_id_fkey foreign key (post_id) references public.discussion_posts(id) on delete cascade;

alter table public.book_tags drop constraint book_tags_tag_id_fkey,
  add constraint book_tags_tag_id_fkey foreign key (tag_id) references public.tags(id) on delete cascade;
alter table public.book_traditions drop constraint book_traditions_tradition_id_fkey,
  add constraint book_traditions_tradition_id_fkey foreign key (tradition_id) references public.traditions(id) on delete cascade;

revoke execute on function public.delete_own_account() from public, anon;
grant  execute on function public.delete_own_account() to authenticated;

commit;