import { supabase } from '../../../lib/supabase';
import { DiscussionPost, PostLike, Profile, QuestionReply } from '../../../types';
import {
  ensureContentTags,
  loadContentTags,
  normalizeCustomTags,
  saveContentTags,
} from '../../../lib/contentTags';

export type DiscussionPostWithAuthor = DiscussionPost & {
  author?: Pick<Profile, 'name' | 'username' | 'avatar_url'> | null;
  userLiked?: boolean;
};

export const DISCUSSION_PAGE_SIZE = 20;
export type DiscussionCursor = Pick<DiscussionPost, 'created_at' | 'id'>;

export interface PostLikeData {
  totalLikes: number;
  isLikedByMe: boolean;
}

const discussionWithAuthor =
  '*, author:profiles!discussion_posts_author_id_fkey(name, username, avatar_url)';

export const getBookSeminarPostId = async (bookId: string): Promise<string | null> => {
  const { data: existing, error: fetchError } = await supabase
    .from('discussion_posts')
    .select('id')
    .eq('book_id', bookId)
    .is('parent_id', null)
    .is('deleted_at', null)
    .maybeSingle();

  if (fetchError) throw fetchError;
  return existing?.id ?? null;
};

export const loadThreadRepliesWithAuthors = async (
  threadId: string,
  userId?: string,
): Promise<DiscussionPostWithAuthor[]> => {
  const { data: replies, error } = await supabase.rpc('get_discussion_thread_replies', {
    thread_id: threadId,
  });
  if (error) throw error;

  const rows = ((replies ?? []) as DiscussionPost[]).filter(
    (reply) => !reply.is_moderated && !reply.deleted_at,
  );
  if (!rows.length) return [];

  const replyIds = rows.map((reply) => reply.id);
  const authorIds = [...new Set(rows.map((reply) => reply.author_id).filter(Boolean))] as string[];

  const [profilesRes, likesRes] = await Promise.all([
    authorIds.length
      ? supabase.from('profiles').select('id, name, username, avatar_url').in('id', authorIds)
      : Promise.resolve({ data: [], error: null }),
    userId
      ? supabase.from('post_likes').select('post_id').eq('user_id', userId).in('post_id', replyIds)
      : Promise.resolve({ data: [], error: null }),
  ]);

  if (profilesRes.error) throw profilesRes.error;
  if (likesRes.error) throw likesRes.error;

  const authors = new Map((profilesRes.data ?? []).map((profile) => [profile.id, profile]));
  const likedSet = new Set((likesRes.data ?? []).map((like) => like.post_id));

  return rows.map((reply) => ({
    ...reply,
    author: reply.author_id ? authors.get(reply.author_id) ?? null : null,
    userLiked: likedSet.has(reply.id),
  }));
};

export const loadAllRepliesForThread = async (threadId: string): Promise<QuestionReply[]> => {
  const allReplies = await loadThreadRepliesWithAuthors(threadId);
  const byParent = new Map<string, DiscussionPostWithAuthor[]>();

  for (const reply of allReplies) {
    if (!reply.parent_id) continue;
    const list = byParent.get(reply.parent_id) ?? [];
    list.push(reply);
    byParent.set(reply.parent_id, list);
  }

  const buildTree = (parentId: string): QuestionReply[] =>
    (byParent.get(parentId) ?? []).map((child) => ({
      id: child.id,
      authorId: child.author_id,
      author: child.author?.name || 'Reader',
      authorAvatar: child.author?.avatar_url || '',
      timeAgo: new Date(child.created_at).toLocaleDateString(),
      text: child.content,
      replies: buildTree(child.id),
    }));

  return buildTree(threadId);
};

export const loadAllReplies = async (): Promise<DiscussionPostWithAuthor[]> => {
  const { data, error } = await supabase
    .from('discussion_posts')
    .select(discussionWithAuthor)
    .not('parent_id', 'is', null)
    .is('deleted_at', null)
    .eq('is_moderated', false)
    .order('created_at', { ascending: true });
  if (error) throw error;
  return (data ?? []) as DiscussionPostWithAuthor[];
};

export const getReplyLikeData = async (replyId: string, userId?: string): Promise<PostLikeData> => {
  const [countRes, likedRes] = await Promise.all([
    supabase
      .from('post_likes')
      .select('*', { count: 'exact', head: true })
      .eq('post_id', replyId),
    userId
      ? supabase
          .from('post_likes')
          .select('post_id')
          .eq('post_id', replyId)
          .eq('user_id', userId)
          .maybeSingle()
      : Promise.resolve({ data: null, error: null }),
  ]);

  if (countRes.error) throw countRes.error;
  if (likedRes.error) throw likedRes.error;
  return { totalLikes: countRes.count ?? 0, isLikedByMe: likedRes.data !== null };
};

export const toggleReplyLike = async (
  replyId: string,
  userId: string,
  isLiked: boolean,
): Promise<void> => {
  const result = isLiked
    ? await supabase.from('post_likes').delete().eq('post_id', replyId).eq('user_id', userId)
    : await supabase.from('post_likes').insert({ post_id: replyId, user_id: userId });
  if (result.error) throw result.error;
};

export const loadDiscussionsWithAuthors = async (): Promise<DiscussionPostWithAuthor[]> => {
  const { data, error } = await supabase
    .from('discussion_posts')
    .select(discussionWithAuthor)
    .is('parent_id', null)
    .is('deleted_at', null)
    .eq('is_moderated', false)
    .order('created_at', { ascending: false });
  if (error) throw error;
  return (data ?? []) as DiscussionPostWithAuthor[];
};

export const loadDiscussionPage = async (
  cursor?: DiscussionCursor,
  customTag?: string | null,
): Promise<DiscussionPostWithAuthor[]> => {
  let query = supabase
    .from('discussion_posts')
    .select(discussionWithAuthor)
    .is('parent_id', null)
    .is('deleted_at', null)
    .is('book_id', null) 
    .eq('is_moderated', false)
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(DISCUSSION_PAGE_SIZE);

  if (customTag) {
    query = query.contains('custom_tags', [customTag]);
  }

  if (cursor) {
    query = query.or(
      `created_at.lt.${cursor.created_at},and(created_at.eq.${cursor.created_at},id.lt.${cursor.id})`,
    );
  }

  const { data, error } = await query;
  if (error) throw error;
  return (data ?? []) as DiscussionPostWithAuthor[];
};

export const loadExistingDiscussionCustomTags = async (): Promise<string[]> => {
  const { data, error } = await supabase
    .from('discussion_posts')
    .select('custom_tags')
    .is('parent_id', null)
    .is('deleted_at', null)
    .eq('is_moderated', false)
    .not('custom_tags', 'is', null)
    .limit(1000);
  if (error) throw error;
  return normalizeCustomTags(
    (data ?? []).flatMap((row) => (row as { custom_tags?: string[] }).custom_tags ?? []),
  );
};

export const loadDiscussionTags = (postIds: string[]) =>
  loadContentTags('discussion_post_tags', 'post_id', postIds);

export const loadDiscussionReplies = async (
  threadId: string,
): Promise<DiscussionPostWithAuthor[]> => {
  const { data, error } = await supabase
    .from('discussion_posts')
    .select(discussionWithAuthor)
    .eq('parent_id', threadId)
    .is('deleted_at', null)
    .eq('is_moderated', false)
    .order('created_at', { ascending: true });
  if (error) throw error;
  return (data ?? []) as DiscussionPostWithAuthor[];
};

export const getPostLikeData = async (postId: string, userId?: string): Promise<PostLikeData> => {
  return getReplyLikeData(postId, userId);
};

export const loadPostLikes = async (postIds: string[]): Promise<PostLike[]> => {
  if (postIds.length === 0) return [];
  const { data, error } = await supabase.from('post_likes').select('*').in('post_id', postIds);
  if (error) throw error;
  return (data ?? []) as PostLike[];
};

export const loadCurrentUserPostLikes = async (
  postIds: string[],
  userId?: string,
): Promise<Set<string>> => {
  if (!userId || postIds.length === 0) return new Set();
  const { data, error } = await supabase
    .from('post_likes')
    .select('post_id')
    .eq('user_id', userId)
    .in('post_id', postIds);
  if (error) throw error;
  return new Set((data ?? []).map((like) => like.post_id));
};

export const togglePostLike = async (
  postId: string,
  userId: string,
  isLiked: boolean,
): Promise<void> => {
  const result = isLiked
    ? await supabase.from('post_likes').delete().eq('post_id', postId).eq('user_id', userId)
    : await supabase.from('post_likes').insert({ post_id: postId, user_id: userId });
  if (result.error) throw result.error;
};

export const createDiscussion = async (
  userId: string,
  title: string,
  content: string,
  presetTags: string[],
  customTags: string[] = [],
): Promise<DiscussionPost> => {
  const normalizedCustomTags = normalizeCustomTags(customTags).slice(0, 3);
  await ensureContentTags(presetTags);
  const { data, error } = await supabase
    .from('discussion_posts')
    .insert({
      author_id: userId,
      parent_id: null,
      title,
      content,
      custom_tags: normalizedCustomTags,
    })
    .select('*')
    .single();
  if (error) throw error;
  await saveContentTags('discussion_post_tags', 'post_id', data.id, presetTags);
  return data as DiscussionPost;
};

export const updateDiscussion = async (
  postId: string,
  userId: string,
  title: string,
  content: string,
  presetTags: string[],
  customTags: string[] = [],
): Promise<DiscussionPost> => {
  const normalizedCustomTags = normalizeCustomTags(customTags).slice(0, 3);
  await ensureContentTags(presetTags);
  const { data, error } = await supabase
    .from('discussion_posts')
    .update({
      title,
      content,
      custom_tags: normalizedCustomTags,
      updated_at: new Date().toISOString(),
    })
    .eq('id', postId)
    .eq('author_id', userId)
    .select('*')
    .single();
  if (error) throw error;
  await saveContentTags('discussion_post_tags', 'post_id', data.id, presetTags);
  return data as DiscussionPost;
};

// Posts are soft-deleted: the database has no DELETE policy for readers
// (see rls_policies.sql), so a real DELETE silently affects no rows.
const softDelete = () => ({ deleted_at: new Date().toISOString() });

export const deleteDiscussion = async (postId: string, userId: string): Promise<void> => {
  const { data, error } = await supabase
    .from('discussion_posts')
    .update(softDelete())
    .eq('id', postId)
    .eq('author_id', userId)
    .is('deleted_at', null)
    .select('id')
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new Error('You do not have permission to delete this discussion.');
};

export const createReply = async (
  userId: string,
  parentId: string,
  content: string,
): Promise<DiscussionPostWithAuthor> => {
  const { data, error } = await supabase
    .from('discussion_posts')
    .insert({ author_id: userId, parent_id: parentId, content })
    .select(discussionWithAuthor)
    .single();
  if (error) throw error;
  return data as DiscussionPostWithAuthor;
};

export const updateDiscussionReply = async (
  replyId: string,
  userId: string,
  newContent: string,
): Promise<void> => {
  const { data, error } = await supabase
    .from('discussion_posts')
    .update({ content: newContent, updated_at: new Date().toISOString() })
    .eq('id', replyId)
    .eq('author_id', userId)
    .select('id')
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new Error('You do not have permission to edit this reply.');
};

export const deleteDiscussionReply = async (replyId: string, userId: string): Promise<void> => {
  const { data, error } = await supabase
    .from('discussion_posts')
    .update(softDelete())
    .eq('id', replyId)
    .eq('author_id', userId)
    .is('deleted_at', null)
    .select('id')
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new Error('You do not have permission to delete this reply.');
};
// Admin only: hide a discussion or reply from everyone else, or show it again.
// The database refuses this for non-admins (see admin_discussion_moderation.sql).
export const setDiscussionPostHidden = async (postId: string, hidden: boolean): Promise<void> => {
  const { data, error } = await supabase
    .from('discussion_posts')
    .update({ is_moderated: hidden })
    .eq('id', postId)
    .is('deleted_at', null)
    .select('id')
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new Error('Only admins can hide or unhide posts.');
};

export interface HiddenDiscussionPost {
  id: string;
  title: string | null;
  content: string;
  parent_id: string | null;
  book_id: string | null;
  created_at: string;
  author: { name: string | null; username: string | null } | null;
}

// Admin only: hidden posts, newest first, for the moderation queue.
export const loadHiddenDiscussionPosts = async (): Promise<HiddenDiscussionPost[]> => {
  const { data, error } = await supabase
    .from('discussion_posts')
    .select(
      'id, title, content, parent_id, book_id, created_at, author:profiles!discussion_posts_author_id_fkey(name, username)',
    )
    .eq('is_moderated', true)
    .is('deleted_at', null)
    .order('created_at', { ascending: false })
    .limit(200);
  if (error) throw error;
  return (data ?? []) as unknown as HiddenDiscussionPost[];
};
