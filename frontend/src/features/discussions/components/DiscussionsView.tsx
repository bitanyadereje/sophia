import React, { useState, useEffect, useRef, useMemo } from 'react';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocation, useNavigate } from 'react-router-dom';
import { Question, QuestionReply, ScreenId, UserProfile } from '../../../types';
import { useLanguage } from '../../../context/LanguageContext';
import {
  createDiscussion,
  createReply,
  deleteDiscussion,
  deleteDiscussionReply,
  loadCurrentUserPostLikes,
  loadDiscussionPage,
  loadDiscussionTags,
  loadDiscussionsWithAuthors,
  loadThreadRepliesWithAuthors,
  setDiscussionPostHidden,
  togglePostLike,
  toggleReplyLike,
  updateDiscussion,
  updateDiscussionReply,
} from '../services/discussion.service';
import { TagPicker } from '../../../components/TagPicker';
import { loadTagCatalog, normalizeCustomTags, tagSlug } from '../../../lib/contentTags';
import { useBookmarks } from '../../saved/useBookmarks';

interface DiscussionsViewProps {
  currentUser?: UserProfile;
  targetQuestionId?: string | null;
  onClearTargetQuestion?: () => void;
  onNavigate: (screen: ScreenId) => void;
  onShowToast: (msg: string) => void;
}

const countAllReplies = (replies: QuestionReply[] = []): number =>
  replies.reduce((count, reply) => count + 1 + countAllReplies(reply.replies ?? []), 0);

const EMPTY_LIKED_IDS = new Set<string>();
const DISCUSSION_PRESET_TAGS = ['Early Texts', 'Philosophy', 'Reflections', 'History'];

const formatEditorialDate = (iso?: string): string => {
  if (!iso) return '';
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return '';
  return parsed.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
};

const extractAuthor = (row: any, fallbackName = 'Reader', fallbackAvatar = '') => {
  const profile = Array.isArray(row?.author)
    ? row.author[0]
    : row?.author ??
      (Array.isArray(row?.profiles) ? row.profiles[0] : row?.profiles) ??
      {};

  const name =
    profile?.name ||
    profile?.full_name ||
    profile?.display_name ||
    profile?.username ||
    row?.author_name ||
    fallbackName;

  const avatar =
    profile?.avatar_url ||
    profile?.avatar ||
    row?.author_avatar ||
    fallbackAvatar;

  return { name, avatar };
};

const AvatarWithFallback: React.FC<{
  src?: string;
  name: string;
  sizeClass?: string;
}> = ({ src, name, sizeClass = 'w-7 h-7' }) => {
  const [failed, setFailed] = useState(false);
  const initial = (name || 'U').charAt(0).toUpperCase();

  if (!src || failed) {
    return (
      <div
        className={`${sizeClass} rounded-full bg-[#362c1b] text-[#dfba69] border border-[#c8a256]/40 font-serif font-semibold text-xs flex items-center justify-center shrink-0 select-none`}
      >
        {initial}
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={name}
      onError={() => setFailed(true)}
      className={`${sizeClass} rounded-full object-cover ring-1 ring-[#c8a256]/30 shrink-0`}
    />
  );
};

interface NestedCommentItemProps {
  comment: QuestionReply;
  postAuthorName: string;
  depth: number;
  currentUser?: UserProfile;
  onToggleLike: (replyId: string, currentlyLiked: boolean) => void;
  onEditReply: (replyId: string, content: string) => Promise<void>;
  onDeleteReply: (replyId: string) => Promise<void>;
  onHideReply: (replyId: string) => Promise<void>;
  inlineReplyingId: string | null;
  onSetInlineReplyingId: (id: string | null) => void;
  onSubmitReply: (parentId: string, replyToAuthor: string, text: string) => void;
}

const NestedCommentItem: React.FC<NestedCommentItemProps> = ({
  comment,
  postAuthorName,
  depth,
  currentUser,
  onToggleLike,
  onEditReply,
  onDeleteReply,
  onHideReply,
  inlineReplyingId,
  onSetInlineReplyingId,
  onSubmitReply,
}) => {
  const { isAmharic } = useLanguage();
  const [inlineText, setInlineText] = useState('');
  const [isEditing, setIsEditing] = useState(false);
  const [editDraft, setEditDraft] = useState(comment.text);
  const [menuOpen, setMenuOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmHide, setConfirmHide] = useState(false);

  const inlineInputRef = useRef<HTMLTextAreaElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const isReplyingHere = inlineReplyingId === comment.id;
  const isCommentOwner = !!currentUser?.id && comment.authorId === currentUser.id;
  const isAdmin = currentUser?.role === 'admin';
  const isThreadAuthor =
    !!postAuthorName &&
    postAuthorName.trim().toLowerCase() === comment.author.trim().toLowerCase();

  useEffect(() => {
    if (isReplyingHere) {
      setTimeout(() => inlineInputRef.current?.focus(), 50);
    } else {
      setInlineText('');
    }
  }, [isReplyingHere]);

  useEffect(() => {
    const handleOutsideClick = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setMenuOpen(false);
        setConfirmDelete(false);
        setConfirmHide(false);
      }
    };
    if (menuOpen) document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, [menuOpen]);

  const isReplyLiked = Boolean(comment.userLiked);
  const displayLikes = Math.max(0, comment.likesCount || 0);

  const handleInlineSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!inlineText.trim()) return;
    onSubmitReply(comment.id, comment.author, inlineText.trim());
    setInlineText('');
    onSetInlineReplyingId(null);
  };

  const handleEditSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const content = editDraft.trim();
    if (!content) return;
    await onEditReply(comment.id, content);
    setIsEditing(false);
  };

  const isRootCard = depth === 0;

  return (
    <div
      id={`comment-${comment.id}`}
      className={
        isRootCard
          ? 'relative group/comment bg-theme-surface rounded-2xl p-4 sm:p-5 border border-[#c8a256]/15 shadow-2xs transition-colors'
          : 'relative group/comment'
      }
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 flex-wrap min-w-0">
          <AvatarWithFallback
            src={comment.authorAvatar}
            name={comment.author}
            sizeClass="w-7 h-7"
          />
          <span className="font-sans font-semibold text-[13.5px] text-theme-main leading-none">
            {comment.author}
          </span>
          {isThreadAuthor && (
            <span className="text-[10.5px] font-sans px-2 py-0.5 rounded-full bg-[#362c1b] text-[#dfba69] border border-[#c8a256]/35 font-medium leading-none">
              Author
            </span>
          )}
          <span className="text-xs font-sans text-theme-muted leading-none">
            {comment.timeAgo}
          </span>
          {comment.replyToAuthor && (
            <span className="text-xs font-sans text-theme-muted leading-none flex items-center gap-1">
              <span>replied to</span>
              <span className="font-medium text-theme-main">
                @{comment.replyToAuthor.replace(/\s+/g, '')}
              </span>
            </span>
          )}
        </div>

        {(isCommentOwner || isAdmin) && !isEditing && (
          <div ref={menuRef} className="relative">
            <button
              type="button"
              onClick={() => {
                setMenuOpen((prev) => !prev);
                setConfirmDelete(false);
                setConfirmHide(false);
              }}
              aria-label="Comment options"
              className="w-7 h-7 rounded-full flex items-center justify-center text-theme-muted hover:text-theme-main hover:bg-theme-subtle transition-colors cursor-pointer"
            >
              <span className="material-symbols-outlined text-[18px]">more_horiz</span>
            </button>

            {menuOpen && (
              <div className="absolute right-0 top-8 z-30 w-44 rounded-xl bg-theme-surface border border-stone-500/25 shadow-2xl py-1.5 text-xs font-sans">
                {confirmHide ? (
                  <div className="px-3.5 py-2 space-y-2">
                    <p className="text-[11px] text-theme-muted leading-snug">
                      {isAmharic
                        ? 'ይህ አስተያየት ከሌሎች አንባቢዎች ይደበቃል። ከአስተዳዳሪ ገጽ መመለስ ይቻላል።'
                        : 'Hide this reflection from other readers? You can restore it from the Admin Dashboard.'}
                    </p>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setMenuOpen(false);
                          setConfirmHide(false);
                          void onHideReply(comment.id);
                        }}
                        className="flex-1 py-1 px-2 rounded bg-amber-600 text-white font-semibold hover:bg-amber-700 cursor-pointer"
                      >
                        {isAmharic ? 'ደብቅ' : 'Hide'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmHide(false)}
                        className="flex-1 py-1 px-2 rounded bg-theme-subtle text-theme-main hover:opacity-80 cursor-pointer"
                      >
                        {isAmharic ? 'ተው' : 'Cancel'}
                      </button>
                    </div>
                  </div>
                ) : !confirmDelete ? (
                  <>
                    {isAdmin && !isCommentOwner && (
                      <button
                        type="button"
                        onClick={() => setConfirmHide(true)}
                        className="w-full px-3.5 py-2 text-left text-amber-500 hover:bg-amber-500/10 flex items-center gap-2 cursor-pointer"
                      >
                        <span className="material-symbols-outlined text-[15px]">visibility_off</span>
                        <span>{isAmharic ? 'ደብቅ' : 'Hide reflection'}</span>
                      </button>
                    )}
                    {isCommentOwner && (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            setEditDraft(comment.text);
                            setIsEditing(true);
                            onSetInlineReplyingId(null);
                            setMenuOpen(false);
                          }}
                          className="w-full px-3.5 py-2 text-left text-theme-main hover:bg-theme-subtle flex items-center gap-2 cursor-pointer"
                        >
                          <span className="material-symbols-outlined text-[15px]">edit</span>
                          <span>{isAmharic ? 'አስተካክል' : 'Edit reflection'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDelete(true)}
                          className="w-full px-3.5 py-2 text-left text-red-400 hover:bg-red-500/10 flex items-center gap-2 cursor-pointer"
                        >
                          <span className="material-symbols-outlined text-[15px]">delete</span>
                          <span>{isAmharic ? 'አጥፋ' : 'Delete reflection'}</span>
                        </button>
                      </>
                    )}
                  </>
                ) : (
                  <div className="px-3.5 py-2 space-y-2">
                    <p className="text-[11px] text-theme-muted leading-snug">
                      {isAmharic ? 'ይህን አስተያየት መሰረዝ ይፈልጋሉ?' : 'Delete this reflection?'}
                    </p>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setMenuOpen(false);
                          setConfirmDelete(false);
                          void onDeleteReply(comment.id);
                        }}
                        className="flex-1 py-1 px-2 rounded bg-red-600 text-white font-semibold hover:bg-red-700 cursor-pointer"
                      >
                        {isAmharic ? 'አዎ' : 'Delete'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDelete(false)}
                        className="flex-1 py-1 px-2 rounded bg-theme-subtle text-theme-main hover:opacity-80 cursor-pointer"
                      >
                        {isAmharic ? 'ተው' : 'Cancel'}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {isEditing ? (
        <form onSubmit={handleEditSubmit} className="mt-2.5 pl-9 flex flex-col gap-2 max-w-2xl">
          <textarea
            rows={3}
            value={editDraft}
            onChange={(e) => setEditDraft(e.target.value)}
            className="w-full text-sm bg-theme-app/50 border border-stone-500/30 rounded-xl p-3 text-theme-main focus:outline-none focus:border-[#dfba69] font-serif resize-y"
          />
          <div className="flex gap-2">
            <button
              type="submit"
              disabled={!editDraft.trim()}
              className="px-3.5 py-1.5 rounded-full text-xs font-sans font-semibold bg-[#dfba69] text-[#171410] disabled:opacity-40 cursor-pointer"
            >
              {isAmharic ? 'አስቀምጥ' : 'Save changes'}
            </button>
            <button
              type="button"
              onClick={() => {
                setEditDraft(comment.text);
                setIsEditing(false);
              }}
              className="px-3 py-1.5 text-xs font-sans text-theme-muted hover:text-theme-main cursor-pointer"
            >
              {isAmharic ? 'ሰርዝ' : 'Cancel'}
            </button>
          </div>
        </form>
      ) : (
        <div className="mt-1.5 pl-9 text-[15px] text-theme-body leading-relaxed whitespace-pre-line font-serif">
          {comment.text}
        </div>
      )}

      <div className="mt-2.5 pl-9 flex items-center gap-5 text-xs font-sans text-theme-muted">
        <button
          type="button"
          onClick={() => onToggleLike(comment.id, isReplyLiked)}
          className={`inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
            isReplyLiked ? 'text-[#dfba69] font-medium' : 'hover:text-theme-main'
          }`}
          title="Like reply"
        >
          <span
            className="material-symbols-outlined text-[15px]"
            style={{ fontVariationSettings: isReplyLiked ? "'FILL' 1" : "'FILL' 0" }}
          >
            thumb_up
          </span>
          {displayLikes > 0 && <span className="tabular-nums text-xs">{displayLikes}</span>}
        </button>

        <button
          type="button"
          onClick={() => onSetInlineReplyingId(isReplyingHere ? null : comment.id)}
          className="font-medium hover:text-theme-main transition-colors cursor-pointer"
        >
          {isReplyingHere ? (isAmharic ? 'ሰርዝ' : 'Cancel') : isAmharic ? 'መልስ ስጥ' : 'Reply'}
        </button>
      </div>

      {isReplyingHere && (
        <form
          onSubmit={handleInlineSubmit}
          className="mt-3 pl-9 flex flex-col gap-2 max-w-2xl animate-in fade-in duration-150"
        >
          <textarea
            ref={inlineInputRef}
            rows={2}
            value={inlineText}
            onChange={(e) => setInlineText(e.target.value)}
            placeholder={
              isAmharic ? `ለ${comment.author} መልስ ስጥ...` : `Reply to ${comment.author}...`
            }
            className="w-full text-sm bg-theme-app/50 border border-stone-500/30 rounded-xl p-3 text-theme-main placeholder:text-theme-muted focus:outline-none focus:border-[#dfba69] font-serif resize-none"
          />
          <div className="flex items-center gap-2">
            <button
              type="submit"
              disabled={!inlineText.trim()}
              className="px-3.5 py-1.5 bg-[#dfba69] text-[#171410] rounded-full text-xs font-sans font-semibold hover:opacity-90 disabled:opacity-40 transition-opacity cursor-pointer"
            >
              {isAmharic ? 'መልስ' : 'Post Reply'}
            </button>
            <button
              type="button"
              onClick={() => onSetInlineReplyingId(null)}
              className="px-2.5 py-1.5 text-xs font-sans text-theme-muted hover:text-theme-main transition-colors cursor-pointer"
            >
              {isAmharic ? 'ሰርዝ' : 'Cancel'}
            </button>
          </div>
        </form>
      )}

      {comment.replies && comment.replies.length > 0 && (
        <div className="relative mt-4 pl-4 sm:pl-5 ml-3.5 border-l border-stone-500/25 hover:border-[#dfba69]/50 transition-colors space-y-4">
          {comment.replies.map((child) => (
            <NestedCommentItem
              key={child.id}
              comment={child}
              postAuthorName={postAuthorName}
              depth={depth + 1}
              currentUser={currentUser}
              onToggleLike={onToggleLike}
              onEditReply={onEditReply}
              onDeleteReply={onDeleteReply}
              onHideReply={onHideReply}
              inlineReplyingId={inlineReplyingId}
              onSetInlineReplyingId={onSetInlineReplyingId}
              onSubmitReply={onSubmitReply}
            />
          ))}
        </div>
      )}
    </div>
  );
};

export const DiscussionsView: React.FC<DiscussionsViewProps> = ({
  currentUser,
  targetQuestionId,
  onNavigate,
  onShowToast,
}) => {
  const { t, isAmharic } = useLanguage();
  const queryClient = useQueryClient();
  const discussionsKey = ['discussion-feed'] as const;
  const tagCatalogQuery = useQuery({
    queryKey: ['content-tag-catalog'],
    queryFn: loadTagCatalog,
    staleTime: 60_000,
  });
  const tagCatalog = tagCatalogQuery.data ?? [];
  const discussionFilters: (string | null)[] = [null, ...DISCUSSION_PRESET_TAGS];

  const navigate = useNavigate();
  const location = useLocation();
  const activeThreadId = targetQuestionId || null;

  const [selectedTopic, setSelectedTopic] = useState<string | null>(null);
  const [activeCustomTag, setActiveCustomTag] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState<'recent' | 'discussed'>('recent');

  const [threadSort, setThreadSort] = useState<'top' | 'newest'>('top');
  const [composerOpen, setComposerOpen] = useState(false);
  const [threadMenuOpen, setThreadMenuOpen] = useState(false);
  const [confirmThreadDelete, setConfirmThreadDelete] = useState(false);
  const [confirmThreadHide, setConfirmThreadHide] = useState(false);
  const threadMenuRef = useRef<HTMLDivElement>(null);

  const [likedQuestions, setLikedQuestions] = useState<Record<string, boolean>>({});
  const { isSaved, toggle: toggleSave } = useBookmarks(currentUser?.id, 'post', onShowToast);

  const toQuestion = React.useCallback(
    (post: any, replies: QuestionReply[] = []): Question => {
      const isCurrentUserPost = Boolean(currentUser?.id && post?.author_id === currentUser.id);
      const { name, avatar } = extractAuthor(
        post,
        isCurrentUserPost ? currentUser?.name || 'Reader' : 'Reader',
        isCurrentUserPost ? currentUser?.avatar || '' : '',
      );

      return {
        id: post.id,
        authorId: post.author_id ?? null,
        author: name,
        authorAvatar: avatar,
        timeAgo: formatEditorialDate(post.created_at),
        createdAt: post.created_at,
        topic: (post.topic || 'Reflections') as Question['topic'],
        tags: post.tags ?? (post.topic ? [post.topic] : []),
        customTags: normalizeCustomTags(post.custom_tags ?? post.customTags ?? []).slice(0, 3),
        title: post.title || 'Discussion',
        body: post.content || '',
        repliesCount: Number(post.reply_count ?? replies.length),
        likesCount: Number(post.like_count ?? post.likesCount ?? 0),
        replies,
      };
    },
    [currentUser?.avatar, currentUser?.id, currentUser?.name],
  );

  const {
    data: discussionsData,
    isPending: isFeedPending,
    isError: isFeedError,
    refetch: refetchFeed,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
  } = useInfiniteQuery({
    queryKey: discussionsKey,
    staleTime: 60_000,
    initialPageParam: undefined as { created_at: string; id: string } | undefined,
    queryFn: async ({ pageParam }) => {
      const posts = await loadDiscussionPage(pageParam);
      if (!posts.length) return [];
      const postIds = posts.map((post) => post.id);
      const [likedIds, tagsByPost] = await Promise.all([
        currentUser?.id
          ? loadCurrentUserPostLikes(postIds, currentUser.id)
          : Promise.resolve(EMPTY_LIKED_IDS),
        loadDiscussionTags(postIds),
      ]);
      return posts.map((post) => ({
        ...toQuestion(post),
        topic: tagsByPost[post.id]?.[0] || 'Reflections',
        tags: tagsByPost[post.id] ?? [],
        userLiked: likedIds.has(post.id),
      }));
    },
    getNextPageParam: (lastPage) =>
      lastPage.length === 20
        ? {
            created_at: lastPage[lastPage.length - 1].createdAt || '',
            id: lastPage[lastPage.length - 1].id,
          }
        : undefined,
  });

  const questions = useMemo<Question[]>(
    () => discussionsData?.pages.flat() ?? [],
    [discussionsData],
  );

  const hasActiveThreadInFeed = Boolean(
    activeThreadId && questions.some((q) => q.id === activeThreadId),
  );

  const { data: fetchedDirectQuestion, isPending: isDirectQuestionPending } = useQuery({
    queryKey: ['discussion-by-id', activeThreadId],
    enabled: Boolean(activeThreadId && !hasActiveThreadInFeed),
    staleTime: 60_000,
    queryFn: async () => {
      const allPosts = await loadDiscussionsWithAuthors();
      const match = allPosts.find((p) => p.id === activeThreadId);
      if (!match) return null;
      const tagsByPost = await loadDiscussionTags([match.id]);
      return {
        ...toQuestion(match),
        topic: tagsByPost[match.id]?.[0] || 'Reflections',
        tags: tagsByPost[match.id] ?? [],
      };
    },
  });

  const updateFeed = (update: (question: Question) => Question | null) => {
    queryClient.setQueryData<any>(discussionsKey, (old: any) =>
      old
        ? {
            ...old,
            pages: old.pages.map((page: Question[]) =>
              page.flatMap((question) => {
                const next = update(question);
                return next ? [next] : [];
              }),
            ),
          }
        : old,
    );
  };

  const prefetchThread = React.useCallback(
    (threadId: string) => {
      void queryClient.prefetchQuery({
        queryKey: ['discussion-thread', threadId, currentUser?.id],
        queryFn: () => loadThreadRepliesWithAuthors(threadId, currentUser?.id || undefined),
        staleTime: 30_000,
      });
    },
    [currentUser?.id, queryClient],
  );

  const threadKey = ['discussion-thread', activeThreadId, currentUser?.id] as const;

  const { data: threadData = [], isPending: isThreadPending } = useQuery({
    queryKey: threadKey,
    queryFn: () => loadThreadRepliesWithAuthors(activeThreadId!, currentUser?.id || undefined),
    enabled: Boolean(activeThreadId),
    staleTime: 30_000,
  });

  useEffect(() => {
    if (!questions.length) return;
    const myLikes: Record<string, boolean> = {};
    questions.forEach((q) => {
      if ((q as any).userLiked) myLikes[q.id] = true;
    });
    setLikedQuestions(myLikes);
  }, [questions]);

  useEffect(() => {
    const handleOutsideClick = (event: MouseEvent) => {
      if (threadMenuRef.current && !threadMenuRef.current.contains(event.target as Node)) {
        setThreadMenuOpen(false);
        setConfirmThreadDelete(false);
        setConfirmThreadHide(false);
      }
    };
    if (threadMenuOpen) document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, [threadMenuOpen]);

  const deleteDiscussionMutation = useMutation({
    mutationFn: (id: string) => deleteDiscussion(id, currentUser!.id),
    onMutate: async (id) => {
      await queryClient.cancelQueries({ queryKey: discussionsKey });
      const previous = queryClient.getQueryData(discussionsKey);
      updateFeed((q) => (q.id === id ? null : q));
      return { previous };
    },
    onError: (_error, _id, context) => {
      if (context?.previous) queryClient.setQueryData(discussionsKey, context.previous);
      onShowToast('Failed to delete. Restored.');
    },
  });

  const deleteReplyMutation = useMutation({
    mutationFn: (replyId: string) => deleteDiscussionReply(replyId, currentUser!.id),
    onMutate: async () => {
      await queryClient.cancelQueries({ queryKey: discussionsKey });
      const previous = queryClient.getQueryData(discussionsKey);
      if (activeThreadId) {
        updateFeed((question) =>
          question.id === activeThreadId
            ? { ...question, repliesCount: Math.max(0, question.repliesCount - 1) }
            : question,
        );
      }
      return { previous };
    },
    onError: (_error, _id, context) => {
      if (context?.previous) queryClient.setQueryData(discussionsKey, context.previous);
      onShowToast('Failed to delete reply. Restored.');
    },
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: threadKey }),
  });

  // Admin moderation: a hidden post disappears for everyone except its author
  // and admins. A database trigger fixes the reply counts, so refetch after.
  const hidePostMutation = useMutation({
    mutationFn: (postId: string) => setDiscussionPostHidden(postId, true),
    onMutate: async (postId) => {
      await queryClient.cancelQueries({ queryKey: discussionsKey });
      const previous = queryClient.getQueryData(discussionsKey);
      updateFeed((q) => (q.id === postId ? null : q));
      return { previous };
    },
    onError: (error: any, _id, context) => {
      if (context?.previous) queryClient.setQueryData(discussionsKey, context.previous);
      onShowToast(error?.message || 'Could not hide the post.');
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: threadKey });
      void queryClient.invalidateQueries({ queryKey: discussionsKey });
    },
  });

  const [inlineReplyingId, setInlineReplyingId] = useState<string | null>(null);
  const [threadReplyInput, setThreadReplyInput] = useState('');
  const composerTextareaRef = useRef<HTMLTextAreaElement>(null);

  const [isNewQuestionModalOpen, setIsNewQuestionModalOpen] = useState(false);
  const [editingQuestion, setEditingQuestion] = useState<Question | null>(null);
  const [newTitle, setNewTitle] = useState('');
  const [newBody, setNewBody] = useState('');
  const [newTags, setNewTags] = useState<string[]>(['Early Texts']);
  const [newCustomTags, setNewCustomTags] = useState<string[]>([]);
  const [customTagInput, setCustomTagInput] = useState('');

  const suggestedCustomTags = useMemo(() => {
    const existingPool = normalizeCustomTags(questions.flatMap((q) => q.customTags ?? []));
    const chosenSlugs = new Set(newCustomTags.map((t) => tagSlug(t)));
    const query = customTagInput.trim().toLowerCase();
    return existingPool
      .filter((tag) => !chosenSlugs.has(tagSlug(tag)))
      .filter((tag) => (!query ? true : tag.toLowerCase().includes(query)))
      .slice(0, 6);
  }, [questions, newCustomTags, customTagInput]);

  const addCustomTagValue = (rawValue: string) => {
    if (newCustomTags.length >= 3) {
      onShowToast('Maximum of 3 custom tags per discussion.');
      return;
    }
    const normalized = normalizeCustomTags([...newCustomTags, rawValue]).slice(0, 3);
    setNewCustomTags(normalized);
    setCustomTagInput('');
  };

  const removeCustomTagValue = (target: string) => {
    setNewCustomTags((prev) => prev.filter((t) => tagSlug(t) !== tagSlug(target)));
  };

  const createDiscussionMutation = useMutation({
    mutationFn: (data: { title: string; body: string; tags: string[]; customTags: string[] }) =>
      createDiscussion(currentUser!.id, data.title, data.body, data.tags, data.customTags),
    onSuccess: (created, variables) => {
      const normalizedCustom = normalizeCustomTags(variables.customTags).slice(0, 3);
      void queryClient.invalidateQueries({ queryKey: ['content-tag-catalog'] });
      queryClient.setQueryData<any>(discussionsKey, (old: any) =>
        old
          ? {
              ...old,
              pages: old.pages.map((page: Question[], index: number) =>
                index === 0
                  ? [
                      toQuestion({
                        ...created,
                        topic: variables.tags[0] || 'Reflections',
                        tags: variables.tags,
                        custom_tags: normalizedCustom,
                        author_id: currentUser?.id,
                        author: {
                          name: currentUser?.name || 'Reader',
                          avatar_url: currentUser?.avatar || '',
                        },
                      }),
                      ...page,
                    ]
                  : page,
              ),
            }
          : old,
      );
      onShowToast('Question posted!');
      navigate(`/discussions/${created.id}`, { state: { fromList: true } });
      setNewTitle('');
      setNewBody('');
      setNewCustomTags([]);
      setCustomTagInput('');
      setEditingQuestion(null);
      setIsNewQuestionModalOpen(false);
    },
    onError: (error: any) => onShowToast(error?.message || 'Could not post question.'),
  });

  useEffect(() => {
    setInlineReplyingId(null);
    setThreadReplyInput('');
    setComposerOpen(false);
    setThreadMenuOpen(false);
    setConfirmThreadDelete(false);
  }, [activeThreadId]);

  const activeQuestion =
    questions.find((q) => q.id === activeThreadId) ??
    (fetchedDirectQuestion?.id === activeThreadId ? fetchedDirectQuestion : undefined);

  const threadReplies = useMemo(() => {
    const byParent = new Map<string, typeof threadData>();
    threadData.forEach((reply) =>
      byParent.set(reply.parent_id!, [...(byParent.get(reply.parent_id!) ?? []), reply]),
    );

    const build = (parentId: string): QuestionReply[] =>
      (byParent.get(parentId) ?? []).map((reply: any) => {
        const isCurrentUserReply = Boolean(currentUser?.id && reply?.author_id === currentUser.id);
        const { name, avatar } = extractAuthor(
          reply,
          isCurrentUserReply ? currentUser?.name || 'Reader' : 'Reader',
          isCurrentUserReply ? currentUser?.avatar || '' : '',
        );

        return {
          id: reply.id,
          authorId: reply.author_id ?? null,
          author: name,
          authorAvatar: avatar,
          timeAgo: formatEditorialDate(reply.created_at),
          text: reply.content,
          likesCount: reply.like_count,
          userLiked: Boolean(reply.userLiked),
          replies: build(reply.id),
        };
      });

    const rootReplies = activeThreadId ? build(activeThreadId) : [];

    if (threadSort === 'top') {
      return [...rootReplies].sort((a, b) => (b.likesCount || 0) - (a.likesCount || 0));
    }
    return [...rootReplies].reverse();
  }, [
    activeThreadId,
    currentUser?.avatar,
    currentUser?.id,
    currentUser?.name,
    threadData,
    threadSort,
  ]);

  const discussionParticipants = useMemo(() => {
    if (!activeQuestion) return [];
    const counts = new Map<string, { name: string; avatar?: string; count: number }>();

    const addParticipant = (name: string, avatar?: string) => {
      const key = name.trim();
      if (!key) return;
      const existing = counts.get(key);
      if (existing) {
        existing.count += 1;
      } else {
        counts.set(key, { name: key, avatar, count: 1 });
      }
    };

    addParticipant(activeQuestion.author, activeQuestion.authorAvatar);

    const walkReplies = (items: QuestionReply[]) => {
      items.forEach((item) => {
        addParticipant(item.author, item.authorAvatar);
        if (item.replies?.length) walkReplies(item.replies);
      });
    };
    walkReplies(threadReplies);

    return Array.from(counts.values());
  }, [activeQuestion, threadReplies]);

  const keepReadingThreads = useMemo(() => {
    if (!activeQuestion) return [];
    const candidates = questions.filter(
      (q) =>
        q.id !== activeQuestion.id && !q.title.toLowerCase().startsWith('discussion:'),
    );
    const sameTopic = candidates.filter((q) => q.topic === activeQuestion.topic);
    const otherTopics = candidates.filter((q) => q.topic !== activeQuestion.topic);
    return [...sameTopic, ...otherTopics].slice(0, 3);
  }, [activeQuestion, questions]);

  const isAuthor = (q: Question) => !!currentUser?.id && q.authorId === currentUser.id;
  const isAdmin = currentUser?.role === 'admin';

  const handleOpenThread = (id: string) => {
    navigate(`/discussions/${id}`, { state: { fromList: !activeThreadId } });
  };

  const handleBackToFeed = () => {
    const cameFromList = (location.state as { fromList?: boolean } | null)?.fromList;
    if (cameFromList) navigate(-1);
    else navigate('/discussions', { replace: true });
  };

  const handleOpenComposer = () => {
    setComposerOpen(true);
    setInlineReplyingId(null);
    setTimeout(() => composerTextareaRef.current?.focus(), 40);
  };

  const handleToggleLike = async (id: string) => {
    if (!currentUser?.id) {
      onShowToast('You must be signed in to like a discussion.');
      return;
    }
    const isLiked = !!likedQuestions[id];
    try {
      await togglePostLike(id, currentUser.id, isLiked);
      setLikedQuestions((prev) => ({ ...prev, [id]: !isLiked }));
      updateFeed((question) =>
        question.id === id
          ? { ...question, likesCount: Math.max(0, question.likesCount + (isLiked ? -1 : 1)) }
          : question,
      );
      onShowToast(isLiked ? 'Like removed' : 'Liked discussion');
    } catch (error: any) {
      onShowToast(error?.message || 'Could not update like.');
    }
  };

  const handleToggleReplyLike = async (replyId: string, currentlyLiked: boolean) => {
    if (!currentUser?.id) {
      onShowToast('You must be signed in to like a reply.');
      return;
    }
    try {
      await toggleReplyLike(replyId, currentUser.id, currentlyLiked);
      await queryClient.invalidateQueries({ queryKey: threadKey });
      onShowToast(currentlyLiked ? 'Like removed' : 'Liked reply');
    } catch (error: any) {
      onShowToast(error?.message || 'Could not update reply like.');
    }
  };

  const handleDirectNestedReply = async (
    parentId: string,
    replyToAuthor: string,
    text: string,
  ) => {
    if (!currentUser?.id) {
      onShowToast('You must be signed in to reply.');
      return;
    }
    try {
      await createReply(currentUser.id, parentId, text);
      await queryClient.invalidateQueries({ queryKey: threadKey });
      if (activeThreadId) {
        updateFeed((question) =>
          question.id === activeThreadId
            ? { ...question, repliesCount: question.repliesCount + 1 }
            : question,
        );
      }
      onShowToast(`Replied to ${replyToAuthor}`);
    } catch (error: any) {
      onShowToast(error?.message || 'Could not post reply.');
    }
  };

  const handleEditNestedReply = async (replyId: string, content: string) => {
    if (!currentUser?.id) {
      onShowToast('You must be signed in to edit a reply.');
      throw new Error('Sign in required');
    }
    try {
      await updateDiscussionReply(replyId, currentUser.id, content);
      await queryClient.invalidateQueries({ queryKey: threadKey });
      onShowToast('Reply updated');
    } catch (error: any) {
      onShowToast(error?.message || 'Could not update reply.');
      throw error;
    }
  };

  const handleDeleteNestedReply = async (replyId: string) => {
    if (!currentUser?.id) {
      onShowToast('You must be signed in to delete a reply.');
      return;
    }
    onShowToast('Reply deleted');
    try {
      await deleteReplyMutation.mutateAsync(replyId);
    } catch {
      // Handled by mutation
    }
  };

  const handleHideNestedReply = async (replyId: string) => {
    if (!isAdmin) return;
    try {
      await hidePostMutation.mutateAsync(replyId);
      onShowToast(isAmharic ? 'አስተያየቱ ተደብቋል' : 'Reflection hidden');
    } catch {
      // Handled by mutation
    }
  };

  const handleHideQuestion = async (id: string) => {
    if (!isAdmin) return;
    if (activeThreadId === id) handleBackToFeed();
    try {
      await hidePostMutation.mutateAsync(id);
      onShowToast(isAmharic ? 'ውይይቱ ተደብቋል' : 'Discussion hidden');
    } catch {
      // Handled by mutation
    }
  };

  const handleSubmitThreadReply = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!activeQuestion) return;
    const text = threadReplyInput.trim();
    if (!text) return;

    if (!currentUser?.id) {
      onShowToast('You must be signed in to reply.');
      return;
    }
    try {
      await createReply(currentUser.id, activeQuestion.id, text);
      await queryClient.invalidateQueries({ queryKey: threadKey });
      updateFeed((question) =>
        question.id === activeQuestion.id
          ? { ...question, repliesCount: question.repliesCount + 1 }
          : question,
      );
      onShowToast('Reflection posted to thread');
      setThreadReplyInput('');
      setComposerOpen(false);
    } catch (error: any) {
      onShowToast(error?.message || 'Could not post reply.');
    }
  };

  const handleOpenNewQuestion = () => {
    setEditingQuestion(null);
    setNewTitle('');
    setNewBody('');
    setNewTags(['Early Texts']);
    setNewCustomTags([]);
    setCustomTagInput('');
    setIsNewQuestionModalOpen(true);
  };

  const handleOpenEditQuestion = (q: Question) => {
    if (!isAuthor(q)) {
      onShowToast('You can only edit questions you authored.');
      return;
    }
    setEditingQuestion(q);
    setNewTitle(q.title);
    setNewBody(q.body);
    setNewTags(q.tags?.length ? q.tags : [q.topic]);
    setNewCustomTags(normalizeCustomTags(q.customTags ?? []).slice(0, 3));
    setCustomTagInput('');
    setIsNewQuestionModalOpen(true);
  };

  const handleConfirmDeleteQuestion = async (id: string) => {
    const target = questions.find((item) => item.id === id);
    if (target && !isAuthor(target)) {
      onShowToast('You can only delete questions you authored.');
      return;
    }
    if (!currentUser?.id) {
      onShowToast('You must be signed in to delete a discussion.');
      return;
    }

    if (activeThreadId === id) handleBackToFeed();
    try {
      await deleteDiscussionMutation.mutateAsync(id);
      onShowToast('Discussion deleted');
    } catch {
      // Handled by mutation
    }
  };

  const handleSubmitQuestionModal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim()) return;

    const pendingCustom = customTagInput.trim()
      ? normalizeCustomTags([...newCustomTags, customTagInput]).slice(0, 3)
      : newCustomTags.slice(0, 3);

    if (editingQuestion) {
      if (!currentUser?.id) {
        onShowToast('You must be signed in to edit a discussion.');
        return;
      }
      try {
        await updateDiscussion(
          editingQuestion.id,
          currentUser.id,
          newTitle,
          newBody,
          newTags,
          pendingCustom,
        );
        void queryClient.invalidateQueries({ queryKey: ['content-tag-catalog'] });
        updateFeed((question) =>
          question.id === editingQuestion.id
            ? {
                ...question,
                title: newTitle,
                body: newBody,
                topic: newTags[0] || 'Reflections',
                tags: newTags,
                customTags: pendingCustom,
              }
            : question,
        );
        onShowToast('Discussion updated');
      } catch (error: any) {
        onShowToast(error?.message || 'Could not update discussion.');
        return;
      }
    } else {
      if (!currentUser?.id) {
        onShowToast('You must be signed in to post a question.');
        return;
      }

      await createDiscussionMutation.mutateAsync({
        title: newTitle,
        body: newBody,
        tags: newTags,
        customTags: pendingCustom,
      });
      return;
    }

    setNewTitle('');
    setNewBody('');
    setNewTags(['Early Texts']);
    setNewCustomTags([]);
    setCustomTagInput('');
    setEditingQuestion(null);
    setIsNewQuestionModalOpen(false);
  };

  const sortedAndFilteredQuestions = useMemo(() => {
    const filtered = questions.filter((q) => {
      const presetTags = q.tags?.length ? q.tags : [q.topic];
      const customTags = q.customTags ?? [];

      if (selectedTopic && !presetTags.some((tag) => tagSlug(tag) === tagSlug(selectedTopic))) {
        return false;
      }
      if (activeCustomTag && !customTags.some((tag) => tagSlug(tag) === tagSlug(activeCustomTag))) {
        return false;
      }
      if (searchQuery.trim()) {
        const query = searchQuery.toLowerCase();
        const searchableTags = [...presetTags, ...customTags];
        return (
          q.title.toLowerCase().includes(query) ||
          q.body.toLowerCase().includes(query) ||
          q.author.toLowerCase().includes(query) ||
          searchableTags.some((tag) => tag.toLocaleLowerCase().includes(query))
        );
      }
      return true;
    });

    const createdAtTime = (question: Question) => {
      const rawDate = question.createdAt || question.timeAgo;
      const timestamp = rawDate ? Date.parse(rawDate) : 0;
      return Number.isFinite(timestamp) ? timestamp : 0;
    };

    const replyCountOf = (question: Question) =>
      Math.max(Number(question.repliesCount ?? 0), countAllReplies(question.replies));

    return [...filtered].sort((a, b) => {
      const recentFirst =
        createdAtTime(b) - createdAtTime(a) || String(b.id).localeCompare(String(a.id));

      if (sortBy === 'discussed') {
        const replyDifference = replyCountOf(b) - replyCountOf(a);
        return replyDifference || recentFirst;
      }

      return recentFirst;
    });
  }, [questions, selectedTopic, activeCustomTag, searchQuery, sortBy]);

  const totalDisplayedContributions = Math.max(
    activeQuestion?.repliesCount || 0,
    countAllReplies(threadReplies),
  );

  if (activeThreadId && !activeQuestion && (isFeedPending || isDirectQuestionPending)) {
    return (
      <div className="flex flex-col min-h-screen bg-theme-app text-theme-body pt-16 pb-20">
        <div className="max-w-5xl xl:max-w-6xl mx-auto w-full px-4 sm:px-6 lg:px-8 pt-6">
          <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_280px] gap-10 lg:gap-12 animate-pulse">
            <div className="space-y-5">
              <div className="h-4 w-32 rounded bg-theme-subtle" />
              <div className="h-48 rounded-2xl bg-theme-surface border border-[#c8a256]/20" />
              <div className="h-24 rounded-2xl bg-theme-surface border border-[#c8a256]/15" />
            </div>
            <div className="space-y-4 lg:border-l lg:border-stone-500/20 lg:pl-8">
              <div className="h-4 w-32 rounded bg-theme-subtle" />
              <div className="h-6 w-full rounded bg-theme-subtle" />
              <div className="h-6 w-full rounded bg-theme-subtle" />
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col min-h-screen bg-theme-app text-theme-body pt-16 pb-28 md:pb-16 transition-colors duration-200">
      <div
        className={`${
          activeQuestion ? 'max-w-5xl xl:max-w-6xl' : 'max-w-4xl xl:max-w-5xl'
        } mx-auto w-full px-4 sm:px-6 lg:px-8 pt-4 sm:pt-6 pb-12 flex flex-col gap-6`}
      >
        {activeQuestion ? (
          <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_280px] gap-10 lg:gap-12 items-start animate-in fade-in duration-150">
            <div className="flex flex-col gap-6 min-w-0">
              <div className="flex items-center justify-between">
                <button
                  type="button"
                  onClick={handleBackToFeed}
                  className="inline-flex items-center gap-2 text-xs sm:text-sm font-sans text-theme-muted hover:text-theme-main transition-colors cursor-pointer group"
                >
                  <span className="material-symbols-outlined text-[16px] group-hover:-translate-x-0.5 transition-transform">
                    arrow_back
                  </span>
                  <span>{isAmharic ? 'ሁሉም ውይይቶች' : 'All discussions'}</span>
                </button>

                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(window.location.href);
                      onShowToast('Thread link copied to clipboard');
                    }}
                    className="w-8 h-8 rounded-full flex items-center justify-center text-theme-muted hover:text-theme-main hover:bg-theme-subtle transition-colors cursor-pointer"
                    title="Share thread"
                  >
                    <span className="material-symbols-outlined text-[17px]">share</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => toggleSave(activeQuestion.id)}
                    className={`w-8 h-8 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
                      isSaved(activeQuestion.id)
                        ? 'text-[#dfba69]'
                        : 'text-theme-muted hover:text-theme-main hover:bg-theme-subtle'
                    }`}
                    title="Bookmark discussion"
                  >
                    <span
                      className="material-symbols-outlined text-[18px]"
                      style={{
                        fontVariationSettings: isSaved(activeQuestion.id) ? "'FILL' 1" : "'FILL' 0",
                      }}
                    >
                      bookmark
                    </span>
                  </button>

                  {(isAuthor(activeQuestion) || isAdmin) && (
                    <div ref={threadMenuRef} className="relative">
                      <button
                        type="button"
                        onClick={() => {
                          setThreadMenuOpen((prev) => !prev);
                          setConfirmThreadDelete(false);
                          setConfirmThreadHide(false);
                        }}
                        aria-label="Discussion options"
                        className="w-8 h-8 rounded-full flex items-center justify-center text-theme-muted hover:text-theme-main hover:bg-theme-subtle transition-colors cursor-pointer"
                      >
                        <span className="material-symbols-outlined text-[18px]">more_horiz</span>
                      </button>

                      {threadMenuOpen && (
                        <div className="absolute right-0 top-9 z-30 w-48 rounded-xl bg-theme-surface border border-stone-500/25 shadow-2xl py-1.5 text-xs font-sans">
                          {confirmThreadHide ? (
                            <div className="px-3.5 py-2 space-y-2">
                              <p className="text-[11px] text-theme-muted leading-snug">
                                {isAmharic
                                  ? 'ይህ ውይይት ከሌሎች አንባቢዎች ይደበቃል። ከአስተዳዳሪ ገጽ መመለስ ይቻላል።'
                                  : 'Hide this discussion from other readers? You can restore it from the Admin Dashboard.'}
                              </p>
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setThreadMenuOpen(false);
                                    setConfirmThreadHide(false);
                                    void handleHideQuestion(activeQuestion.id);
                                  }}
                                  className="flex-1 py-1 px-2 rounded bg-amber-600 text-white font-semibold hover:bg-amber-700 cursor-pointer"
                                >
                                  {isAmharic ? 'ደብቅ' : 'Hide'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmThreadHide(false)}
                                  className="flex-1 py-1 px-2 rounded bg-theme-subtle text-theme-main hover:opacity-80 cursor-pointer"
                                >
                                  {isAmharic ? 'ተው' : 'Cancel'}
                                </button>
                              </div>
                            </div>
                          ) : !confirmThreadDelete ? (
                            <>
                              {isAdmin && !isAuthor(activeQuestion) && (
                                <button
                                  type="button"
                                  onClick={() => setConfirmThreadHide(true)}
                                  className="w-full px-3.5 py-2 text-left text-amber-500 hover:bg-amber-500/10 flex items-center gap-2 cursor-pointer"
                                >
                                  <span className="material-symbols-outlined text-[15px]">
                                    visibility_off
                                  </span>
                                  <span>{isAmharic ? 'ውይይቱን ደብቅ' : 'Hide discussion'}</span>
                                </button>
                              )}
                              {isAuthor(activeQuestion) && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setThreadMenuOpen(false);
                                      handleOpenEditQuestion(activeQuestion);
                                    }}
                                    className="w-full px-3.5 py-2 text-left text-theme-main hover:bg-theme-subtle flex items-center gap-2 cursor-pointer"
                                  >
                                    <span className="material-symbols-outlined text-[15px]">edit</span>
                                    <span>{isAmharic ? 'ጥያቄ አስተካክል' : 'Edit discussion'}</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmThreadDelete(true)}
                                    className="w-full px-3.5 py-2 text-left text-red-400 hover:bg-red-500/10 flex items-center gap-2 cursor-pointer"
                                  >
                                    <span className="material-symbols-outlined text-[15px]">delete</span>
                                    <span>{isAmharic ? 'ጥያቄ አጥፋ' : 'Delete discussion'}</span>
                                  </button>
                                </>
                              )}
                            </>
                          ) : (
                            <div className="px-3.5 py-2 space-y-2">
                              <p className="text-[11px] text-theme-muted leading-snug">
                                {isAmharic
                                  ? 'ይህን ውይይት በቋሚነት ማጥፋት ይፈልጋሉ?'
                                  : 'Permanently delete this discussion?'}
                              </p>
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setThreadMenuOpen(false);
                                    setConfirmThreadDelete(false);
                                    void handleConfirmDeleteQuestion(activeQuestion.id);
                                  }}
                                  className="flex-1 py-1 px-2 rounded bg-red-600 text-white font-semibold hover:bg-red-700 cursor-pointer"
                                >
                                  {isAmharic ? 'አዎ' : 'Delete'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmThreadDelete(false)}
                                  className="flex-1 py-1 px-2 rounded bg-theme-subtle text-theme-main hover:opacity-80 cursor-pointer"
                                >
                                  {isAmharic ? 'ተው' : 'Cancel'}
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>

              <article className="bg-theme-surface rounded-2xl p-6 sm:p-8 border border-[#c8a256]/25 shadow-sm flex flex-col gap-4">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex flex-wrap gap-1.5">
                    {(activeQuestion.tags?.length ? activeQuestion.tags : [activeQuestion.topic]).map(
                      (tag) => (
                        <span
                          key={`preset-${tagSlug(tag)}`}
                          className="rounded-full border border-theme bg-theme-subtle px-2.5 py-1 text-[10px] font-sans font-semibold text-theme-accent"
                        >
                          {tag}
                        </span>
                      ),
                    )}
                    {(activeQuestion.customTags ?? []).map((tag) => (
                      <span
                        key={`custom-${tagSlug(tag)}`}
                        className="rounded-full border border-[#c8a256]/40 bg-[#362c1b] text-[#dfba69] px-2.5 py-1 text-[10px] font-sans"
                      >
                        {tag}
                      </span>
                    ))}
                  </div>

                  {activeQuestion.bookTitle && (
                    <div className="flex items-center gap-1.5 text-xs text-theme-muted font-serif">
                      <span className="material-symbols-outlined text-[14px] text-[#dfba69]">
                        menu_book
                      </span>
                      <span>{activeQuestion.bookTitle}</span>
                    </div>
                  )}
                </div>

                <h1 className="font-serif text-[28px] sm:text-[34px] font-bold text-theme-main leading-[1.16] tracking-tight">
                  {activeQuestion.title}
                </h1>

                {activeQuestion.body && (
                  <div className="font-serif text-[15.5px] sm:text-[16.5px] text-theme-body/90 leading-relaxed whitespace-pre-line space-y-3">
                    {activeQuestion.body}
                  </div>
                )}

                <div className="flex items-center gap-2.5 pt-1">
                  <AvatarWithFallback
                    src={activeQuestion.authorAvatar}
                    name={activeQuestion.author}
                    sizeClass="w-7 h-7"
                  />
                  <span className="font-sans font-semibold text-sm text-theme-main">
                    {activeQuestion.author}
                  </span>
                  {isAuthor(activeQuestion) && (
                    <span className="text-[11px] font-sans px-2 py-0.5 rounded-full bg-[#362c1b] text-[#dfba69] border border-[#c8a256]/35 font-medium leading-none">
                      Author
                    </span>
                  )}
                  <span className="text-xs font-sans text-theme-muted">
                    {activeQuestion.timeAgo}
                  </span>
                </div>

                <div className="pt-4 mt-1 border-t border-stone-500/20 flex items-center justify-between gap-4 flex-wrap text-xs sm:text-sm font-sans">
                  <div className="flex items-center gap-4">
                    <button
                      type="button"
                      onClick={() => handleToggleLike(activeQuestion.id)}
                      className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full border transition-colors cursor-pointer ${
                        likedQuestions[activeQuestion.id]
                          ? 'bg-[#362c1b] border-[#c8a256]/55 text-[#dfba69] font-semibold'
                          : 'bg-theme-app/40 border-stone-500/25 text-[#dfba69] hover:border-[#c8a256]/50'
                      }`}
                    >
                      <span
                        className="material-symbols-outlined text-[15px]"
                        style={{
                          fontVariationSettings: likedQuestions[activeQuestion.id]
                            ? "'FILL' 1"
                            : "'FILL' 0",
                        }}
                      >
                        thumb_up
                      </span>
                      <span className="tabular-nums">{activeQuestion.likesCount}</span>
                    </button>

                    <div className="inline-flex items-center gap-1.5 text-theme-muted">
                      <span className="material-symbols-outlined text-[16px]">
                        chat_bubble_outline
                      </span>
                      <span>
                        {totalDisplayedContributions}{' '}
                        {isAmharic
                          ? 'አስተያየቶች'
                          : totalDisplayedContributions === 1
                          ? 'contribution'
                          : 'contributions'}
                      </span>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={handleOpenComposer}
                    className="px-4 py-1.5 rounded-full bg-[#dfba69] text-[#171410] font-semibold text-xs sm:text-[13px] hover:opacity-90 active:scale-[0.98] transition-all cursor-pointer shadow-xs"
                  >
                    {isAmharic ? 'አስተያየት ጻፍ' : 'Write a reflection'}
                  </button>
                </div>
              </article>

              <section className="flex flex-col gap-4 pt-1">
                <div className="flex items-center justify-between pb-1">
                  <h2 className="font-serif font-bold text-xl sm:text-[22px] text-theme-main flex items-baseline gap-2.5">
                    <span>{isAmharic ? 'ውይይት' : 'Discussion'}</span>
                    <span className="text-sm font-sans font-normal text-theme-muted">
                      {totalDisplayedContributions}
                    </span>
                  </h2>

                  {threadReplies.length > 1 && (
                    <div className="flex items-center gap-1 text-xs font-sans">
                      <button
                        type="button"
                        onClick={() => setThreadSort('top')}
                        className={`px-3 py-1 rounded-full border transition-colors cursor-pointer ${
                          threadSort === 'top'
                            ? 'bg-[#362c1b] text-[#dfba69] border-[#c8a256]/40 font-medium'
                            : 'border-transparent text-theme-muted hover:text-theme-main'
                        }`}
                      >
                        {isAmharic ? 'ተወዳጅ' : 'Top'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setThreadSort('newest')}
                        className={`px-3 py-1 rounded-full border transition-colors cursor-pointer ${
                          threadSort === 'newest'
                            ? 'bg-[#362c1b] text-[#dfba69] border-[#c8a256]/40 font-medium'
                            : 'border-transparent text-theme-muted hover:text-theme-main'
                        }`}
                      >
                        {isAmharic ? 'አዲስ' : 'Newest'}
                      </button>
                    </div>
                  )}
                </div>

                {composerOpen && (
                  <form
                    onSubmit={handleSubmitThreadReply}
                    className="rounded-2xl bg-theme-surface border border-[#c8a256]/40 p-4 flex flex-col gap-3 animate-in fade-in duration-150"
                  >
                    <div className="flex items-start gap-3">
                      <AvatarWithFallback
                        src={currentUser?.avatar}
                        name={currentUser?.name || 'User'}
                        sizeClass="w-7 h-7"
                      />
                      <textarea
                        ref={composerTextareaRef}
                        rows={4}
                        maxLength={2500}
                        value={threadReplyInput}
                        onChange={(e) => setThreadReplyInput(e.target.value)}
                        onKeyDown={(e) => {
                          if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                            e.preventDefault();
                            void handleSubmitThreadReply();
                          }
                        }}
                        placeholder={
                          isAmharic
                            ? 'ታሪካዊ ግንዛቤ፣ ጥቅስ ወይም መልስ ያጋሩ...'
                            : 'Share a dialectical reflection, textual citation, or answer...'
                        }
                        className="w-full text-sm sm:text-[15px] bg-transparent text-theme-main placeholder:text-theme-muted focus:outline-none font-serif resize-y"
                      />
                    </div>

                    <div className="flex items-center justify-between pt-2.5 border-t border-stone-500/20 pl-10">
                      <span className="text-[11px] font-sans text-theme-muted">
                        {threadReplyInput.length}/2500
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setComposerOpen(false);
                            setThreadReplyInput('');
                          }}
                          className="px-3 py-1.5 text-xs font-sans text-theme-muted hover:text-theme-main cursor-pointer"
                        >
                          {isAmharic ? 'ሰርዝ' : 'Cancel'}
                        </button>
                        <button
                          type="submit"
                          disabled={!threadReplyInput.trim()}
                          className="px-4 py-1.5 rounded-full text-xs font-sans font-semibold bg-[#dfba69] text-[#171410] hover:opacity-90 disabled:opacity-40 transition-opacity cursor-pointer"
                        >
                          {isAmharic ? 'አስተያየት ላክ' : 'Post reflection'}
                        </button>
                      </div>
                    </div>
                  </form>
                )}

                {isThreadPending && threadReplies.length === 0 ? (
                  <div className="space-y-4 animate-pulse pt-1">
                    <div className="h-24 rounded-2xl bg-theme-surface border border-[#c8a256]/15" />
                    <div className="h-24 rounded-2xl bg-theme-surface border border-[#c8a256]/15" />
                  </div>
                ) : threadReplies.length > 0 ? (
                  <div className="flex flex-col gap-4">
                    {threadReplies.map((reply) => (
                      <NestedCommentItem
                        key={reply.id}
                        comment={reply}
                        postAuthorName={activeQuestion.author}
                        depth={0}
                        currentUser={currentUser}
                        onToggleLike={handleToggleReplyLike}
                        onEditReply={handleEditNestedReply}
                        onDeleteReply={handleDeleteNestedReply}
                        onHideReply={handleHideNestedReply}
                        inlineReplyingId={inlineReplyingId}
                        onSetInlineReplyingId={setInlineReplyingId}
                        onSubmitReply={handleDirectNestedReply}
                      />
                    ))}
                  </div>
                ) : (
                  <div className="py-10 text-center rounded-2xl bg-theme-surface border border-[#c8a256]/15">
                    <span className="material-symbols-outlined text-3xl text-theme-muted/50 mb-2">
                      forum
                    </span>
                    <h3 className="font-serif text-base font-bold text-theme-main">
                      {isAmharic ? 'እስካሁን ምንም አስተያየት የለም' : 'No reflections yet'}
                    </h3>
                    <p className="text-xs text-theme-muted mt-1 max-w-sm mx-auto font-sans">
                      {isAmharic
                        ? 'መልስ፣ ታሪካዊ ግንዛቤ ወይም ማሰላሰያ በማጋራት የመጀመሪያው አንባቢ ይሁኑ።'
                        : 'Be the first reader to contribute an answer, historical insight, or dialectical reflection.'}
                    </p>
                  </div>
                )}
              </section>
            </div>

            <aside className="lg:sticky lg:top-24 flex flex-col gap-7 pt-1 lg:border-l lg:border-stone-500/20 lg:pl-8">
              <div className="flex flex-col gap-3.5">
                <h3 className="font-serif text-[15px] font-bold text-theme-main">
                  {isAmharic ? 'በዚህ ውይይት ውስጥ' : 'In this discussion'}
                </h3>
                <div className="space-y-3">
                  {discussionParticipants.map((participant) => (
                    <div
                      key={participant.name}
                      className="flex items-center justify-between gap-2 text-xs font-sans"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <AvatarWithFallback
                          src={participant.avatar}
                          name={participant.name}
                          sizeClass="w-6 h-6"
                        />
                        <span className="text-theme-main/90 font-medium truncate">
                          {participant.name}
                        </span>
                      </div>
                      <span className="text-theme-muted tabular-nums">{participant.count}</span>
                    </div>
                  ))}
                </div>
              </div>

              {keepReadingThreads.length > 0 && (
                <div className="flex flex-col gap-4 pt-5 border-t border-stone-500/20">
                  <h3 className="font-serif text-[15px] font-bold text-theme-main">
                    {isAmharic ? 'ማንበብዎን ይቀጥሉ' : 'Keep reading'}
                  </h3>
                  <div className="divide-y divide-stone-500/20">
                    {keepReadingThreads.map((related, idx) => (
                      <button
                        key={related.id}
                        type="button"
                        onMouseEnter={() => prefetchThread(related.id)}
                        onClick={() => handleOpenThread(related.id)}
                        className={`w-full text-left group cursor-pointer block ${
                          idx > 0 ? 'pt-3.5' : ''
                        } ${idx < keepReadingThreads.length - 1 ? 'pb-3.5' : ''}`}
                      >
                        <p className="font-serif text-sm font-bold text-theme-main group-hover:text-[#dfba69] transition-colors leading-snug">
                          {related.title}
                        </p>
                        <p className="text-[11px] font-sans text-theme-muted mt-1">
                          {related.topic} · {related.repliesCount}{' '}
                          {related.repliesCount === 1 ? 'contribution' : 'contributions'}
                        </p>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </aside>
          </div>
        ) : (
          <>
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-theme pb-4">
              <div>
                <h1 className="font-serif text-[22px] sm:text-[26px] font-bold text-theme-main">
                  {isAmharic ? 'የማህበረሰብ ውይይቶች' : 'Community Discussions'}
                </h1>
                <p className="page-subtitle text-xs sm:text-sm text-theme-muted font-sans">
                  {isAmharic
                    ? 'ጥልቅ የውይይት ርዕሶች፣ የጽሑፍ ጥያቄዎች እና ምሁራዊ ውይይቶች'
                    : 'Deep-dive dialectical threads, textual inquiries, and scholarly discourse'}
                </p>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => onNavigate('colloquium')}
                  className="text-xs font-serif text-theme-muted hover:text-theme-main transition-colors flex items-center gap-1.5 cursor-pointer px-3 py-1.5 rounded-lg hover:bg-theme-subtle group border border-theme"
                >
                  <span className="material-symbols-outlined text-[15px] text-theme-accent group-hover:scale-105 transition-transform">
                    forum
                  </span>
                  <span>{isAmharic ? 'የመጽሐፍ ሴሚናሮች' : 'Book Seminars'}</span>
                </button>
              </div>
            </div>

            <div className="relative">
              <span className="material-symbols-outlined absolute left-3.5 top-1/2 -translate-y-1/2 text-theme-subtle text-[18px]">
                search
              </span>
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={
                  isAmharic
                    ? 'ውይይቶችን፣ ደራሲያንን ወይም ጥያቄዎችን ፈልግ...'
                    : 'Search discussions, authors, or textual questions...'
                }
                className="w-full bg-theme-surface border border-[#d6d0c4] dark:border-stone-700 rounded-full pl-10 pr-4 py-2.5 text-xs sm:text-sm text-theme-main placeholder:text-stone-600 dark:placeholder:text-stone-300 focus:outline-none focus:border-stone-400 dark:focus:border-stone-500 shadow-2xs font-sans"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="absolute right-3.5 top-1/2 -translate-y-1/2 text-theme-subtle hover:text-theme-main cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[16px]">close</span>
                </button>
              )}
            </div>

            <div className="flex items-center justify-between gap-2 pb-1">
              <div className="flex min-w-0 flex-nowrap overflow-x-auto gap-1.5">
                {discussionFilters.map((topic) => {
                  let label = topic ?? 'All';
                  if (isAmharic) {
                    if (topic === null) label = 'ሁሉም';
                    else if (topic === 'Early Texts') label = 'ቀደምት ጽሑፎች';
                    else if (topic === 'Philosophy') label = 'ፍልስፍና';
                    else if (topic === 'Reflections') label = 'ማሰላሰያዎች';
                    else if (topic === 'History') label = 'ታሪክ';
                  }
                  return (
                    <button
                      key={topic ?? '__all_topics__'}
                      type="button"
                      onClick={() => {
                        setSelectedTopic(topic);
                        setActiveCustomTag(null);
                      }}
                      className={`text-[11px] font-label-md px-3 py-1.5 rounded-full whitespace-nowrap shrink-0 transition-all cursor-pointer ${
                        selectedTopic === topic && !activeCustomTag
                          ? 'bg-theme-main text-white font-semibold shadow-xs'
                          : 'bg-theme-subtle text-theme-muted hover:bg-theme-muted'
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>

              <button
                type="button"
                onClick={() => setSortBy(sortBy === 'recent' ? 'discussed' : 'recent')}
                className="text-[11px] font-label-md text-theme-muted hover:text-theme-main flex items-center gap-1 whitespace-nowrap pl-2 shrink-0 cursor-pointer"
              >
                <span className="material-symbols-outlined text-[14px]">swap_vert</span>
                <span>
                  {sortBy === 'recent'
                    ? isAmharic
                      ? 'የቅርብ ጊዜ'
                      : 'Recent'
                    : isAmharic
                    ? 'ብዙ የተወያየበት'
                    : 'Most Discussed'}
                </span>
              </button>
            </div>

            {activeCustomTag && (
              <div className="flex items-center justify-between gap-2 rounded-xl border border-[#c8a256]/35 bg-theme-surface px-3.5 py-2 text-xs font-sans">
                <div className="flex items-center gap-2 text-theme-main">
                  <span className="text-theme-muted">
                    {isAmharic ? 'የተመረጠ ብጁ መለያ፡' : 'Custom tag filter:'}
                  </span>
                  <span className="rounded-full bg-[#362c1b] text-[#dfba69] border border-[#c8a256]/40 px-2.5 py-0.5 font-medium">
                    {activeCustomTag}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveCustomTag(null)}
                  className="text-theme-muted hover:text-theme-main underline cursor-pointer"
                >
                  {isAmharic ? 'አጽዳ' : 'Clear'}
                </button>
              </div>
            )}

            {tagCatalogQuery.isPending && (
              <p className="text-xs text-theme-muted">
                {isAmharic ? 'መለያዎች በመጫን ላይ…' : 'Loading available tags…'}
              </p>
            )}
            {tagCatalogQuery.isError && (
              <div role="alert" className="flex flex-wrap items-center gap-2 text-xs text-red-600">
                <span>{isAmharic ? 'መለያዎች አልተጫኑም።' : 'Could not load existing tags.'}</span>
                <button
                  type="button"
                  onClick={() => void tagCatalogQuery.refetch()}
                  className="min-h-10 underline"
                >
                  {isAmharic ? 'እንደገና ሞክር' : 'Retry'}
                </button>
              </div>
            )}
            {isFeedPending && (
              <p role="status" className="py-4 text-center text-sm text-theme-muted">
                {isAmharic ? 'ውይይቶችን በመጫን ላይ…' : 'Loading discussions…'}
              </p>
            )}
            {isFeedError && (
              <div
                role="alert"
                className="flex flex-wrap items-center justify-center gap-2 rounded-xl border border-red-500/20 bg-red-500/5 p-4 text-sm text-red-700"
              >
                <span>{isAmharic ? 'ውይይቶችን መጫን አልተቻለም።' : 'Could not load discussions.'}</span>
                <button
                  type="button"
                  onClick={() => void refetchFeed()}
                  className="min-h-10 underline"
                >
                  {isAmharic ? 'እንደገና ሞክር' : 'Retry'}
                </button>
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {sortedAndFilteredQuestions.map((q) => {
                const isLiked = !!likedQuestions[q.id];
                const saved = isSaved(q.id);
                const likesCount = q.likesCount;
                const totalReplies = q.repliesCount;

                const presetTags = q.tags?.length ? q.tags : [q.topic];
                const customTags = q.customTags ?? [];
                const combinedTags = [
                  ...presetTags.map((label) => ({ label, isCustom: false })),
                  ...customTags.map((label) => ({ label, isCustom: true })),
                ];
                const visiblePills = combinedTags.slice(0, 3);
                const overflowCount = Math.max(0, combinedTags.length - 3);

                return (
                  <article
                    key={q.id}
                    onMouseEnter={() => prefetchThread(q.id)}
                    onClick={() => handleOpenThread(q.id)}
                    className="bg-theme-surface rounded-xl p-4 sm:p-5 border border-theme shadow-xs hover:border-theme-accent/60 hover:shadow-md transition-all cursor-pointer flex flex-col justify-between gap-3 group"
                  >
                    <div className="flex flex-col gap-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <AvatarWithFallback
                            src={q.authorAvatar}
                            name={q.author}
                            sizeClass="w-7 h-7"
                          />
                          <div className="flex items-center gap-1.5 text-xs truncate">
                            <span className="font-semibold text-theme-main font-serif truncate">
                              {q.author}
                            </span>
                            <span className="text-theme-subtle">·</span>
                            <span className="text-theme-subtle text-[11px] font-sans whitespace-nowrap">
                              {q.timeAgo}
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        {visiblePills.map((pill) =>
                          pill.isCustom ? (
                            <button
                              key={`custom-${tagSlug(pill.label)}`}
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setSelectedTopic(null);
                                setActiveCustomTag((prev) =>
                                  prev && tagSlug(prev) === tagSlug(pill.label) ? null : pill.label,
                                );
                              }}
                              className="rounded-full border border-[#c8a256]/40 bg-[#362c1b]/80 text-[#dfba69] hover:border-[#dfba69] px-2.5 py-0.5 text-[10px] font-sans cursor-pointer transition-colors"
                            >
                              {pill.label}
                            </button>
                          ) : (
                            <span
                              key={`preset-${tagSlug(pill.label)}`}
                              className="rounded-full border border-theme bg-theme-subtle px-2.5 py-0.5 text-[10px] text-theme-accent"
                            >
                              {pill.label}
                            </span>
                          ),
                        )}
                        {overflowCount > 0 && (
                          <span className="rounded-full border border-theme bg-theme-subtle/70 px-2 py-0.5 text-[10px] font-sans text-theme-muted">
                            +{overflowCount}
                          </span>
                        )}
                      </div>

                      <h3 className="font-serif text-[15px] sm:text-[16px] font-bold text-theme-main leading-snug group-hover:text-theme-accent transition-colors">
                        {q.title}
                      </h3>
                      <p className="text-xs sm:text-[13px] text-theme-muted leading-relaxed line-clamp-3 font-serif">
                        {q.body}
                      </p>

                      {q.bookTitle && (
                        <div className="flex items-center gap-1 text-[11px] text-theme-accent font-serif pt-0.5">
                          <span className="material-symbols-outlined text-[13px]">menu_book</span>
                          <span className="truncate">
                            {q.bookTitle} {q.chapter ? `• ${q.chapter}` : ''}
                          </span>
                        </div>
                      )}
                    </div>

                    <div
                      className="pt-2.5 border-t border-theme-subtle flex items-center justify-between text-xs text-theme-muted"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <div className="flex items-center gap-3 sm:gap-4">
                        <button
                          type="button"
                          onClick={() => handleOpenThread(q.id)}
                          className="flex items-center gap-1 hover:text-theme-accent cursor-pointer font-sans"
                        >
                          <span className="material-symbols-outlined text-[16px]">
                            chat_bubble_outline
                          </span>
                          <span>
                            {totalReplies} {isAmharic ? 'መልሶች' : 'Replies'}
                          </span>
                        </button>

                        <button
                          type="button"
                          onClick={() => handleToggleLike(q.id)}
                          className={`flex items-center gap-1 cursor-pointer transition-colors font-sans ${
                            isLiked ? 'text-theme-accent font-semibold' : 'hover:text-theme-main'
                          }`}
                        >
                          <span
                            className="material-symbols-outlined text-[16px]"
                            style={{ fontVariationSettings: isLiked ? "'FILL' 1" : "'FILL' 0" }}
                          >
                            thumb_up
                          </span>
                          <span>{likesCount}</span>
                        </button>
                      </div>

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => toggleSave(q.id)}
                          className={`cursor-pointer transition-colors p-1 rounded hover:bg-theme-subtle ${
                            saved ? 'text-theme-gold' : 'hover:text-theme-main'
                          }`}
                        >
                          <span
                            className="material-symbols-outlined text-[17px]"
                            style={{ fontVariationSettings: saved ? "'FILL' 1" : "'FILL' 0" }}
                          >
                            bookmark
                          </span>
                        </button>
                      </div>
                    </div>
                  </article>
                );
              })}

              {!isFeedPending && !isFeedError && sortedAndFilteredQuestions.length === 0 && (
                <div className="col-span-full bg-theme-subtle rounded-xl p-8 text-center border border-theme mt-2">
                  <span className="material-symbols-outlined text-3xl text-theme-subtle mb-1">
                    search_off
                  </span>
                  <h3 className="font-serif text-[16px] font-bold text-theme-main">
                    {isAmharic ? 'ምንም ውይይቶች አልተገኙም' : 'No discussions found'}
                  </h3>
                  <p className="text-xs text-theme-muted mt-1 font-sans">
                    {isAmharic
                      ? 'የፍለጋ መስፈርትዎን የሚያሟላ ምንም ውይይት አልተገኘም።'
                      : 'No discussions matched your search criteria.'}
                  </p>
                </div>
              )}
            </div>
            {hasNextPage && !searchQuery.trim() && (
              <div className="col-span-full flex justify-center pt-3">
                <button
                  type="button"
                  onClick={() => void fetchNextPage()}
                  disabled={isFetchingNextPage}
                  className="px-4 py-2 rounded-lg bg-theme-subtle text-theme-main text-xs font-semibold disabled:opacity-50"
                >
                  {isFetchingNextPage ? 'Loading…' : isAmharic ? 'ተጨማሪ ጫን' : 'Load more'}
                </button>
              </div>
            )}
          </>
        )}
      </div>

      {!activeThreadId && (
        <button
          type="button"
          onClick={handleOpenNewQuestion}
          className="fixed bottom-20 right-5 sm:bottom-8 sm:right-8 lg:bottom-10 lg:right-10 z-30 inline-flex items-center gap-2 px-4 sm:px-5 py-2.5 sm:py-3 rounded-full bg-theme-main hover:opacity-95 text-white font-serif text-xs sm:text-sm font-semibold tracking-wide shadow-xl active:scale-[0.98] transition-all cursor-pointer"
        >
          <span className="material-symbols-outlined text-[18px]">add</span>
          <span>{isAmharic ? 'ጥያቄ ጠይቅ' : 'Ask Question'}</span>
        </button>
      )}

      {isNewQuestionModalOpen && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 p-0 sm:p-4">
          <form
            onSubmit={handleSubmitQuestionModal}
            className="w-full sm:max-w-lg bg-theme-surface rounded-t-2xl sm:rounded-2xl p-5 shadow-2xl border border-theme max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between pb-3 border-b border-theme">
              <div className="flex items-center gap-2">
                <span className="material-symbols-outlined text-theme-accent text-[20px]">
                  psychology_alt
                </span>
                <h3 className="font-serif text-lg font-bold text-theme-main">
                  {editingQuestion
                    ? isAmharic
                      ? 'ጥያቄ አስተካክል'
                      : 'Edit Question'
                    : isAmharic
                    ? 'ጥያቄ ጠይቅ'
                    : 'Ask a Question'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setIsNewQuestionModalOpen(false)}
                className="text-theme-subtle hover:text-theme-main p-1 rounded-full cursor-pointer"
              >
                <span className="material-symbols-outlined text-[20px]">close</span>
              </button>
            </div>

            <div className="mt-4 space-y-4">
              <div>
                {tagCatalogQuery.isPending && (
                  <p role="status" className="mb-2 text-xs text-theme-muted">
                    {isAmharic ? 'መለያዎች በመጫን ላይ…' : 'Loading tag catalog…'}
                  </p>
                )}
                {tagCatalogQuery.isError && (
                  <div
                    role="alert"
                    className="mb-2 flex flex-wrap items-center gap-2 text-xs text-red-600"
                  >
                    <span>
                      {isAmharic ? 'መለያዎች አልተጫኑም።' : 'Could not load existing tags.'}
                    </span>
                    <button
                      type="button"
                      onClick={() => void tagCatalogQuery.refetch()}
                      className="min-h-10 underline"
                    >
                      {isAmharic ? 'እንደገና ሞክር' : 'Retry'}
                    </button>
                  </div>
                )}
                <label className="block text-[11px] font-label-md uppercase tracking-wider text-theme-muted font-semibold mb-1.5">
                  {isAmharic ? 'የክፍል ዓይነት' : 'Topic Category'}
                </label>
                <TagPicker
                  label={isAmharic ? 'የውይይት መለያዎች' : 'Discussion tags'}
                  value={newTags}
                  onChange={setNewTags}
                  presets={DISCUSSION_PRESET_TAGS}
                  availableTags={tagCatalog
                    .filter(
                      (tag) => tag.category === 'discussion_topic' || tag.category === 'content',
                    )
                    .map((tag) => tag.name)}
                  isAmharic={isAmharic}
                  presetLabels={
                    isAmharic
                      ? {
                          'Early Texts': 'ቀደምት ጽሑፎች',
                          Philosophy: 'ፍልስፍና',
                          Reflections: 'ማሰላሰያዎች',
                          History: 'ታሪክ',
                        }
                      : undefined
                  }
                />
              </div>

              <div className="pt-2 border-t border-theme/60">
                <div className="flex items-center justify-between mb-1.5">
                  <label className="block text-[11px] font-label-md uppercase tracking-wider text-theme-muted font-semibold">
                    {isAmharic ? 'ብጁ መለያዎች (እስከ 3)' : 'Custom Tags (Max 3)'}
                  </label>
                  <span className="text-[11px] font-sans text-theme-muted tabular-nums">
                    {newCustomTags.length}/3
                  </span>
                </div>

                {newCustomTags.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 mb-2">
                    {newCustomTags.map((tag) => (
                      <span
                        key={tagSlug(tag)}
                        className="inline-flex items-center gap-1 rounded-full border border-[#c8a256]/40 bg-[#362c1b] text-[#dfba69] px-2.5 py-0.5 text-xs font-sans"
                      >
                        <span>{tag}</span>
                        <button
                          type="button"
                          onClick={() => removeCustomTagValue(tag)}
                          aria-label={`Remove ${tag}`}
                          className="hover:text-white cursor-pointer"
                        >
                          ×
                        </button>
                      </span>
                    ))}
                  </div>
                )}

                <input
                  type="text"
                  disabled={newCustomTags.length >= 3}
                  value={customTagInput}
                  onChange={(e) => setCustomTagInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ',') {
                      e.preventDefault();
                      if (customTagInput.trim()) addCustomTagValue(customTagInput);
                    }
                  }}
                  placeholder={
                    newCustomTags.length >= 3
                      ? isAmharic
                        ? 'ከፍተኛው 3 ብጁ መለያዎች ደርሰዋል'
                        : 'Limit of 3 custom tags reached'
                      : isAmharic
                      ? 'ብጁ መለያ ጽፈው Enter ይጫኑ…'
                      : 'Type a custom tag and press Enter…'
                  }
                  className="w-full bg-theme-subtle border border-theme rounded-lg px-3 py-2 text-xs sm:text-sm text-theme-main focus:outline-none focus:border-theme-accent disabled:opacity-50"
                />

                {newCustomTags.length < 3 && suggestedCustomTags.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5 mt-2">
                    <span className="text-[10px] font-sans text-theme-muted">
                      {isAmharic ? 'ምክሮች፡' : 'Suggestions:'}
                    </span>
                    {suggestedCustomTags.map((suggestion) => (
                      <button
                        key={tagSlug(suggestion)}
                        type="button"
                        onClick={() => addCustomTagValue(suggestion)}
                        className="rounded-full border border-theme bg-theme-app/60 hover:border-[#c8a256]/50 px-2 py-0.5 text-[10px] font-sans text-theme-main cursor-pointer transition-colors"
                      >
                        + {suggestion}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <label className="block text-[11px] font-label-md uppercase tracking-wider text-theme-muted font-semibold mb-1.5">
                  {isAmharic ? 'የጥያቄው ርዕስ' : 'Question Title'}
                </label>
                <input
                  type="text"
                  required
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder="e.g. How does ontological corruption differ from moral guilt?"
                  className="w-full bg-theme-subtle border border-theme rounded-lg p-2.5 text-sm text-theme-main focus:outline-none focus:border-theme-accent font-serif"
                />
              </div>

              <div>
                <label className="block text-[11px] font-label-md uppercase tracking-wider text-theme-muted font-semibold mb-1.5">
                  {isAmharic ? 'ዝርዝር እና አውድ' : 'Details & Context'}
                </label>
                <textarea
                  rows={4}
                  value={newBody}
                  onChange={(e) => setNewBody(e.target.value)}
                  placeholder="Provide chapter citations, textual excerpts, or context..."
                  className="w-full bg-theme-subtle border border-theme rounded-lg p-3 text-xs sm:text-sm text-theme-main focus:outline-none focus:border-theme-accent resize-none font-serif"
                />
              </div>
            </div>

            <div className="flex gap-2 mt-5 pt-3 border-t border-theme">
              <button
                type="button"
                onClick={() => setIsNewQuestionModalOpen(false)}
                className="flex-1 py-2.5 rounded-lg bg-theme-subtle hover:bg-theme-muted text-theme-main font-label-md text-xs uppercase tracking-wider cursor-pointer border border-theme transition-colors"
              >
                {t('common.cancel', 'Cancel')}
              </button>
              <button
                type="submit"
                className="flex-1 py-2.5 rounded-lg bg-theme-main text-white font-label-md text-xs uppercase tracking-wider font-semibold cursor-pointer hover:bg-theme-main/90 transition-opacity"
              >
                {editingQuestion
                  ? isAmharic
                    ? 'ለውጦችን አስቀምጥ'
                    : 'Save Changes'
                  : isAmharic
                  ? 'ጥያቄ አስገባ'
                  : 'Post Question'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};