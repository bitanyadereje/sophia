import { supabase } from '../../../lib/supabase';
import { Profile, ReviewComment } from '../../../types';
import type { ReviewLikeData } from './reviewInteraction.service';

export type ReviewCommentWithAuthor = ReviewComment & {
  parent_id?: string | null;
  author?: Pick<Profile, 'name' | 'username' | 'avatar_url'> | null;
  replies?: ReviewCommentTree[];
};

export type ReviewCommentTree = ReviewCommentWithAuthor & {
  parent_id: string | null;
  replies: ReviewCommentTree[];
};

export const loadReviewCommentsForReviews = async (reviewIds: string[]): Promise<ReviewCommentWithAuthor[]> => {
  if (reviewIds.length === 0) return [];

  const { data, error } = await supabase
    .from('review_comments')
    .select('*, parent_id, author:profiles!review_comments_user_id_fkey(name, username, avatar_url)')
    .in('review_id', reviewIds)
    .order('created_at', { ascending: true });
  if (error) throw error;
  return (data ?? []) as ReviewCommentWithAuthor[];
};

export const loadReviewComments = async (reviewId: string): Promise<ReviewCommentWithAuthor[]> =>
  loadReviewCommentsForReviews([reviewId]);

export const addReviewComment = async (
  reviewId: string,
  userId: string,
  content: string,
): Promise<ReviewCommentWithAuthor> => {
  const { data, error } = await supabase
    .from('review_comments')
    .insert({ review_id: reviewId, user_id: userId, content, parent_id: null })
    .select('*, parent_id, author:profiles!review_comments_user_id_fkey(name, username, avatar_url)')
    .single();
  if (error) throw error;
  return data as ReviewCommentWithAuthor;
};

export const addNestedComment = async (
  reviewId: string,
  userId: string,
  content: string,
  parentId: string,
): Promise<ReviewCommentWithAuthor> => {
  const { data, error } = await supabase
    .from('review_comments')
    .insert({ review_id: reviewId, user_id: userId, content, parent_id: parentId })
    .select('*, parent_id, author:profiles!review_comments_user_id_fkey(name, username, avatar_url)')
    .single();
  if (error) throw error;
  return data as ReviewCommentWithAuthor;
};

export const updateReviewComment = async (
  commentId: string,
  userId: string,
  newContent: string,
): Promise<void> => {
  const { data, error } = await supabase
    .from('review_comments')
    .update({ content: newContent })
    .eq('id', commentId)
    .eq('user_id', userId)
    .select('id')
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new Error('You do not have permission to edit this comment.');
};

// Authors delete their own comments. Admins may delete any comment (the
// database enforces this with an admin-only DELETE policy).
export const deleteReviewComment = async (
  commentId: string,
  userId: string,
  options: { asAdmin?: boolean } = {},
): Promise<void> => {
  let query = supabase.from('review_comments').delete().eq('id', commentId);
  if (!options.asAdmin) query = query.eq('user_id', userId);
  const { data, error } = await query.select('id').maybeSingle();
  if (error) throw error;
  if (!data) throw new Error('You do not have permission to delete this comment.');
};

export const buildCommentTree = (flatComments: ReviewCommentWithAuthor[]): ReviewCommentTree[] => {
  const commentsById = new Map<string, ReviewCommentTree>();
  flatComments.forEach((comment) => {
    commentsById.set(comment.id, { ...comment, parent_id: comment.parent_id ?? null, replies: [] });
  });

  const roots: ReviewCommentTree[] = [];
  commentsById.forEach((comment) => {
    const parent = comment.parent_id ? commentsById.get(comment.parent_id) : undefined;
    if (parent) parent.replies.push(comment);
    else roots.push(comment);
  });
  return roots;
};

export const getCommentLikesBatch = async (
  commentIds: string[],
  userId?: string,
): Promise<Record<string, ReviewLikeData>> => {
  if (commentIds.length === 0) return {};

  const [allLikesRes, userLikesRes] = await Promise.all([
    supabase.from('review_comment_likes').select('comment_id').in('comment_id', commentIds),
    userId
      ? supabase
          .from('review_comment_likes')
          .select('comment_id')
          .eq('user_id', userId)
          .in('comment_id', commentIds)
      : Promise.resolve({ data: [], error: null }),
  ]);

  if (allLikesRes.error) throw allLikesRes.error;
  if (userLikesRes.error) throw userLikesRes.error;

  const counts = new Map<string, number>();
  for (const row of allLikesRes.data ?? []) {
    counts.set(row.comment_id, (counts.get(row.comment_id) ?? 0) + 1);
  }
  const likedByMe = new Set((userLikesRes.data ?? []).map((row) => row.comment_id));

  const result: Record<string, ReviewLikeData> = {};
  for (const id of commentIds) {
    result[id] = {
      totalLikes: counts.get(id) ?? 0,
      isLikedByMe: likedByMe.has(id),
    };
  }
  return result;
};

export const getCommentLikeData = async (
  commentId: string,
  userId?: string,
): Promise<ReviewLikeData> => {
  const batch = await getCommentLikesBatch([commentId], userId);
  return batch[commentId] ?? { totalLikes: 0, isLikedByMe: false };
};

export const toggleCommentLike = async (
  commentId: string,
  userId: string,
  isLiked: boolean,
): Promise<void> => {
  const result = isLiked
    ? await supabase.from('review_comment_likes').delete().eq('comment_id', commentId).eq('user_id', userId)
    : await supabase.from('review_comment_likes').insert({ comment_id: commentId, user_id: userId });
  if (result.error) throw result.error;
};