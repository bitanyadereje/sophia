import { supabase } from '../../../lib/supabase';
import { DiscussionPost, PostLike, Profile, QuestionReply } from '../../../types';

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

export const getOrCreateBookSeminarPostId = async (
  book: { id: string; title: string; author_name: string; description?: string },
  userId?: string,
): Promise<string | null> => {
  const { data: existing, error: fetchError } = await supabase
    .from('discussion_posts')
    .select('id')
    .eq('book_id', book.id)
    .is('parent_id', null)
    .maybeSingle();

  if (fetchError) throw fetchError;
  if (existing?.id) return existing.id;

  if (!userId) return null;

  const { data: created, error: insertError } = await supabase
    .from('discussion_posts')
    .insert({
      author_id: userId,
      book_id: book.id,
      parent_id: null,
      title: `Discussion: ${book.title}`,
      content:
        book.description ||
        `Book seminar discussion for ${book.title} by ${book.author_name}.`,
    })
    .select('id')
    .single();

  if (insertError) {
    if (insertError.code === '23505') {
      const { data: retry, error: retryError } = await supabase
        .from('discussion_posts')
        .select('id')
        .eq('book_id', book.id)
        .is('parent_id', null)
        .single();
      if (retryError) throw retryError;
      return retry.id;
    }
    throw insertError;
  }

  return created.id;
};

export const loadThreadRepliesWithAuthors = async (
  threadId: string,
  userId?: string,
): Promise<DiscussionPostWithAuthor[]> => {
  const { data: replies, error } = await supabase.rpc('get_discussion_thread_replies', {
    thread_id: threadId,
  });
  if (error) throw error;

  const rows = (replies ?? []) as DiscussionPost[];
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
    .is('book_id', null)
    .is('deleted_at', null)
    .order('created_at', { ascending: false });
  if (error) throw error;
  return (data ?? []) as DiscussionPostWithAuthor[];
};

export const loadDiscussionPage = async (
  cursor?: DiscussionCursor,
): Promise<DiscussionPostWithAuthor[]> => {
  let query = supabase
    .from('discussion_posts')
    .select(discussionWithAuthor)
    .is('parent_id', null)
    .is('book_id', null)
    .is('deleted_at', null)
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(DISCUSSION_PAGE_SIZE);
  if (cursor) {
    query = query.or(
      `created_at.lt.${cursor.created_at},and(created_at.eq.${cursor.created_at},id.lt.${cursor.id})`,
    );
  }
  const { data, error } = await query;
  if (error) throw error;
  return (data ?? []) as DiscussionPostWithAuthor[];
};

const topicTagSlugs: Record<string, string> = {
  'Early Texts': 'early-texts',
  Philosophy: 'philosophy',
  Reflections: 'reflections',
  History: 'history',
};

const tagIdCache = new Map<string, string>();

export const loadDiscussionTopics = async (postIds: string[]): Promise<Record<string, string>> => {
  if (!postIds.length) return {};
  const { data, error } = await supabase
    .from('discussion_post_tags')
    .select('post_id, tag:tags(name, slug)')
    .in('post_id', postIds);
  if (error) throw error;
  const topics: Record<string, string> = {};
  for (const row of data ?? []) {
    const tag = row.tag as { name?: string; slug?: string } | null;
    if (tag?.name) topics[row.post_id] = tag.name;
  }
  return topics;
};

const saveDiscussionTopic = async (postId: string, topic: string): Promise<void> => {
  const slug = topicTagSlugs[topic];
  if (!slug) throw new Error(`Unknown discussion topic: ${topic}`);

  let tagId = tagIdCache.get(slug);
  if (!tagId) {
    const { data: tag, error: tagError } = await supabase
      .from('tags')
      .select('id')
      .eq('slug', slug)
      .maybeSingle();
    if (tagError) throw tagError;
    if (!tag) throw new Error(`Discussion topic tag "${topic}" is missing from the database.`);
    tagId = tag.id;
    tagIdCache.set(slug, tagId);
  }

  const { error: clearError } = await supabase
    .from('discussion_post_tags')
    .delete()
    .eq('post_id', postId);
  if (clearError) throw clearError;
  const { error: insertError } = await supabase
    .from('discussion_post_tags')
    .insert({ post_id: postId, tag_id: tagId });
  if (insertError) throw insertError;
};

export const loadDiscussionReplies = async (
  threadId: string,
): Promise<DiscussionPostWithAuthor[]> => {
  const { data, error } = await supabase
    .from('discussion_posts')
    .select(discussionWithAuthor)
    .eq('parent_id', threadId)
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
  topic: string,
): Promise<DiscussionPost> => {
  const { data, error } = await supabase
    .from('discussion_posts')
    .insert({ author_id: userId, parent_id: null, title, content })
    .select('*')
    .single();
  if (error) throw error;
  try {
    await saveDiscussionTopic(data.id, topic);
  } catch (tagError) {
    await supabase.from('discussion_posts').delete().eq('id', data.id).eq('author_id', userId);
    throw tagError;
  }
  return data as DiscussionPost;
};

export const updateDiscussion = async (
  postId: string,
  userId: string,
  title: string,
  content: string,
  topic: string,
): Promise<DiscussionPost> => {
  const { data, error } = await supabase
    .from('discussion_posts')
    .update({ title, content, updated_at: new Date().toISOString() })
    .eq('id', postId)
    .eq('author_id', userId)
    .select('*')
    .single();
  if (error) throw error;
  await saveDiscussionTopic(data.id, topic);
  return data as DiscussionPost;
};

export const deleteDiscussion = async (postId: string, userId: string): Promise<void> => {
  const { data, error } = await supabase
    .from('discussion_posts')
    .delete()
    .eq('id', postId)
    .eq('author_id', userId)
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
    .delete()
    .eq('id', replyId)
    .eq('author_id', userId)
    .select('id')
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new Error('You do not have permission to delete this reply.');
};