import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Book, DialecticComment, ScreenId, UserProfile } from '../../../types';
import { useLanguage } from '../../../context/LanguageContext';
import {
  createReply,
  deleteDiscussionReply,
  getBookSeminarPostId,
  loadThreadRepliesWithAuthors,
  setDiscussionPostHidden,
  toggleReplyLike,
  updateDiscussionReply,
} from '../services/discussion.service';

interface ColloquiumViewProps {
  book: Book;
  seminarPostId?: string | null;
  currentUser: UserProfile;
  comments?: DialecticComment[];
  onAddComment?: (comment: DialecticComment) => void;
  onBack: () => void;
  onNavigate: (screen: ScreenId) => void;
  onShowToast: (msg: string) => void;
}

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

const countAllContributions = (items: DialecticComment[]): number =>
  items.reduce((sum, item) => sum + 1 + countAllContributions(item.replies ?? []), 0);

const AvatarBadge: React.FC<{ src?: string; name: string; sizeClass?: string }> = ({
  src,
  name,
  sizeClass = 'w-7 h-7',
}) => {
  const [failed, setFailed] = useState(false);
  const initial = (name || 'R').charAt(0).toUpperCase();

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

interface SeminarCommentNodeProps {
  comment: DialecticComment;
  depth: number;
  currentUser?: UserProfile;
  activeReplyId: string | null;
  onSetActiveReplyId: (id: string | null) => void;
  onSubmitNestedReply: (parentId: string, content: string) => Promise<void>;
  onToggleLike: (commentId: string, currentLiked: boolean) => Promise<void>;
  onSaveEdit: (commentId: string, newContent: string) => Promise<void>;
  onDelete: (commentId: string) => Promise<void>;
  onHide: (commentId: string) => Promise<void>;
}

const SeminarCommentNode: React.FC<SeminarCommentNodeProps> = ({
  comment,
  depth,
  currentUser,
  activeReplyId,
  onSetActiveReplyId,
  onSubmitNestedReply,
  onToggleLike,
  onSaveEdit,
  onDelete,
  onHide,
}) => {
  const { isAmharic } = useLanguage();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [confirmHide, setConfirmHide] = useState(false);
  const [isHiding, setIsHiding] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [editDraft, setEditDraft] = useState(comment.content.join('\n\n'));
  const [isSavingEdit, setIsSavingEdit] = useState(false);
  const [collapsed, setCollapsed] = useState(false);

  const [inlineReplyDraft, setInlineReplyDraft] = useState('');
  const [isSendingReply, setIsSendingReply] = useState(false);

  const editTextareaRef = useRef<HTMLTextAreaElement>(null);
  const replyTextareaRef = useRef<HTMLTextAreaElement>(null);

  const isReplyingHere = activeReplyId === comment.id;
  const isDeleted = comment.author === '[deleted]';
  const isOwner = Boolean(currentUser?.id) && comment.authorId === currentUser?.id;
  const canManage = !isDeleted && isOwner;
  const canHide = !isDeleted && !isOwner && currentUser?.role === 'admin';

  useEffect(() => {
    if (isEditing) {
      setTimeout(() => {
        const el = editTextareaRef.current;
        if (el) {
          el.focus();
          el.setSelectionRange(el.value.length, el.value.length);
        }
      }, 30);
    }
  }, [isEditing]);

  useEffect(() => {
    if (isReplyingHere) {
      setTimeout(() => replyTextareaRef.current?.focus(), 40);
    } else {
      setInlineReplyDraft('');
    }
  }, [isReplyingHere]);

  const isLiked = Boolean(comment.userAssented);
  const displayLikes = Math.max(0, comment.assents || 0);

  const handleEditSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = editDraft.trim();
    if (!trimmed || isSavingEdit) return;
    setIsSavingEdit(true);
    try {
      await onSaveEdit(comment.id, trimmed);
      setIsEditing(false);
    } finally {
      setIsSavingEdit(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (isDeleting) return;
    setIsDeleting(true);
    try {
      await onDelete(comment.id);
    } catch {
      // The parent shows the error toast.
    } finally {
      setIsDeleting(false);
      setConfirmDelete(false);
    }
  };

  const handleConfirmHide = async () => {
    if (isHiding) return;
    setIsHiding(true);
    try {
      await onHide(comment.id);
    } catch {
      // The parent shows the error toast.
    } finally {
      setIsHiding(false);
      setConfirmHide(false);
    }
  };

  const handleInlineReplySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = inlineReplyDraft.trim();
    if (!trimmed || isSendingReply) return;
    setIsSendingReply(true);
    try {
      await onSubmitNestedReply(comment.id, trimmed);
      setInlineReplyDraft('');
      onSetActiveReplyId(null);
      setCollapsed(false);
    } finally {
      setIsSendingReply(false);
    }
  };

  const startEditing = () => {
    if (!canManage || isEditing) return;
    setEditDraft(comment.content.join('\n\n'));
    setIsEditing(true);
    setConfirmDelete(false);
    onSetActiveReplyId(null);
  };

  const isRoot = depth === 0;
  const childCount = comment.replies ? countAllContributions(comment.replies) : 0;

  return (
    <div
      className={
        isRoot
          ? 'bg-theme-surface rounded-2xl p-4 sm:p-5 border border-[#c8a256]/15 shadow-2xs transition-colors'
          : 'relative'
      }
    >
      <div className="group/self">
        <div className="flex items-center gap-2.5 flex-wrap min-w-0">
          <AvatarBadge
            src={comment.avatar}
            name={comment.author}
            sizeClass={isRoot ? 'w-7 h-7' : 'w-6 h-6'}
          />
          <span
            className={`font-sans font-semibold text-[13.5px] leading-none ${
              isDeleted ? 'text-theme-muted italic' : 'text-theme-main'
            }`}
          >
            {comment.author}
          </span>
          <span className="text-xs font-sans text-theme-muted leading-none">
            {comment.timeLocation}
          </span>
        </div>

        {isEditing ? (
          <form onSubmit={handleEditSubmit} className="mt-2.5 pl-9 flex flex-col gap-2 max-w-2xl">
            <textarea
              ref={editTextareaRef}
              rows={3}
              value={editDraft}
              onChange={(e) => setEditDraft(e.target.value)}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                  e.preventDefault();
                  void handleEditSubmit(e);
                } else if (e.key === 'Escape') {
                  setEditDraft(comment.content.join('\n\n'));
                  setIsEditing(false);
                }
              }}
              className="w-full text-[15px] bg-theme-app/50 border border-[#c8a256]/45 rounded-xl p-3 text-theme-main focus:outline-none focus:border-[#dfba69] font-serif leading-relaxed resize-y"
            />
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setEditDraft(comment.content.join('\n\n'));
                  setIsEditing(false);
                }}
                className="px-2.5 py-1 text-[11px] font-sans text-theme-muted hover:text-theme-main cursor-pointer"
              >
                {isAmharic ? 'ሰርዝ' : 'Cancel'}
              </button>
              <button
                type="submit"
                disabled={!editDraft.trim() || isSavingEdit}
                className="px-3 py-1 rounded-full text-[11px] font-sans font-semibold bg-[#dfba69] text-[#171410] hover:opacity-90 disabled:opacity-40 cursor-pointer"
              >
                {isSavingEdit
                  ? isAmharic
                    ? 'በማስቀመጥ ላይ...'
                    : 'Saving...'
                  : isAmharic
                  ? 'አስቀምጥ'
                  : 'Save'}
              </button>
            </div>
          </form>
        ) : (
          <>
            <div
              onDoubleClick={startEditing}
              title={
                canManage
                  ? isAmharic
                    ? 'ለማስተካከል ሁለት ጊዜ ይንኩ'
                    : 'Double-click to edit'
                  : undefined
              }
              className="mt-1.5 pl-9 text-[15px] text-theme-body leading-relaxed whitespace-pre-line font-serif"
            >
              {comment.content.map((p, i) => (
                <p key={i}>{p}</p>
              ))}
            </div>

            {!isDeleted && (
              <div className="mt-2 pl-9 flex items-center gap-3 flex-wrap text-xs font-sans text-theme-muted">
                <button
                  type="button"
                  onClick={() => void onToggleLike(comment.id, isLiked)}
                  className={`inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                    isLiked ? 'text-[#dfba69] font-medium' : 'hover:text-theme-main'
                  }`}
                >
                  <span
                    className="material-symbols-outlined text-[15px]"
                    style={{ fontVariationSettings: isLiked ? "'FILL' 1" : "'FILL' 0" }}
                  >
                    thumb_up
                  </span>
                  <span className="tabular-nums">
                    {displayLikes}{' '}
                    {isAmharic ? 'መውደዶች' : displayLikes === 1 ? 'Like' : 'Likes'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setConfirmDelete(false);
                    onSetActiveReplyId(isReplyingHere ? null : comment.id);
                  }}
                  className="font-medium hover:text-theme-main transition-colors cursor-pointer"
                >
                  {isReplyingHere
                    ? isAmharic
                      ? 'ሰርዝ'
                      : 'Cancel'
                    : isAmharic
                    ? 'መልስ ስጥ'
                    : 'Reply'}
                </button>

                {canManage && (
                  <>
                    <span className="text-theme-subtle/35 select-none">·</span>

                    {!confirmDelete ? (
                      <div className="inline-flex items-center gap-1 opacity-60 sm:opacity-0 sm:group-hover/self:opacity-100 focus-within:opacity-100 transition-opacity">
                        <button
                          type="button"
                          onClick={startEditing}
                          aria-label={isAmharic ? 'አስተካክል' : 'Edit'}
                          title={isAmharic ? 'አስተካክል' : 'Edit'}
                          className="w-6 h-6 rounded-md inline-flex items-center justify-center text-theme-muted hover:text-[#dfba69] hover:bg-theme-subtle/80 transition-colors cursor-pointer"
                        >
                          <span className="material-symbols-outlined text-[13.5px]">edit</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => setConfirmDelete(true)}
                          aria-label={isAmharic ? 'አጥፋ' : 'Delete'}
                          title={isAmharic ? 'አጥፋ' : 'Delete'}
                          className="w-6 h-6 rounded-md inline-flex items-center justify-center text-theme-muted hover:text-red-400 hover:bg-red-500/10 transition-colors cursor-pointer"
                        >
                          <span className="material-symbols-outlined text-[13.5px]">delete</span>
                        </button>
                      </div>
                    ) : (
                      <div className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-red-500/10 border border-red-500/25 text-[11px]">
                        <span className="text-red-300/90">
                          {isAmharic ? 'ይሰረዝ?' : 'Delete?'}
                        </span>
                        <button
                          type="button"
                          disabled={isDeleting}
                          onClick={() => void handleConfirmDelete()}
                          className="font-semibold text-red-400 hover:underline cursor-pointer disabled:opacity-50"
                        >
                          {isDeleting ? '...' : isAmharic ? 'አዎ' : 'Yes'}
                        </button>
                        <span className="text-theme-subtle">·</span>
                        <button
                          type="button"
                          onClick={() => setConfirmDelete(false)}
                          className="text-theme-muted hover:text-theme-main cursor-pointer"
                        >
                          {isAmharic ? 'አይ' : 'No'}
                        </button>
                      </div>
                    )}
                  </>
                )}

                {canHide && (
                  <>
                    <span className="text-theme-subtle/35 select-none">·</span>

                    {!confirmHide ? (
                      <button
                        type="button"
                        onClick={() => setConfirmHide(true)}
                        aria-label={isAmharic ? 'ደብቅ' : 'Hide'}
                        title={isAmharic ? 'ደብቅ (አስተዳዳሪ)' : 'Hide (admin)'}
                        className="w-6 h-6 rounded-md inline-flex items-center justify-center text-theme-muted hover:text-amber-500 hover:bg-amber-500/10 transition-colors cursor-pointer opacity-60 sm:opacity-0 sm:group-hover/self:opacity-100 focus:opacity-100"
                      >
                        <span className="material-symbols-outlined text-[13.5px]">visibility_off</span>
                      </button>
                    ) : (
                      <div className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-amber-500/10 border border-amber-500/25 text-[11px]">
                        <span className="text-amber-300/90">
                          {isAmharic ? 'ይደበቅ?' : 'Hide from readers?'}
                        </span>
                        <button
                          type="button"
                          disabled={isHiding}
                          onClick={() => void handleConfirmHide()}
                          className="font-semibold text-amber-500 hover:underline cursor-pointer disabled:opacity-50"
                        >
                          {isHiding ? '...' : isAmharic ? 'አዎ' : 'Yes'}
                        </button>
                        <span className="text-theme-subtle">·</span>
                        <button
                          type="button"
                          onClick={() => setConfirmHide(false)}
                          className="text-theme-muted hover:text-theme-main cursor-pointer"
                        >
                          {isAmharic ? 'አይ' : 'No'}
                        </button>
                      </div>
                    )}
                  </>
                )}
              </div>
            )}
          </>
        )}

        {isReplyingHere && !isEditing && (
          <form
            onSubmit={handleInlineReplySubmit}
            className="mt-3 pl-9 flex flex-col gap-2 max-w-2xl"
          >
            <textarea
              ref={replyTextareaRef}
              rows={2}
              value={inlineReplyDraft}
              onChange={(e) => setInlineReplyDraft(e.target.value)}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                  e.preventDefault();
                  void handleInlineReplySubmit(e);
                } else if (e.key === 'Escape') {
                  onSetActiveReplyId(null);
                }
              }}
              placeholder={
                isAmharic
                  ? `ለ${comment.author} መልስ ስጥ...`
                  : `Reply to ${comment.author}...`
              }
              className="w-full text-sm bg-theme-app/50 border border-stone-500/30 rounded-xl p-3 text-theme-main placeholder:text-theme-muted focus:outline-none focus:border-[#dfba69] font-serif resize-none"
            />
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => onSetActiveReplyId(null)}
                className="px-2.5 py-1 text-xs font-sans text-theme-muted hover:text-theme-main cursor-pointer"
              >
                {isAmharic ? 'ሰርዝ' : 'Cancel'}
              </button>
              <button
                type="submit"
                disabled={!inlineReplyDraft.trim() || isSendingReply}
                className="px-3.5 py-1 bg-[#dfba69] text-[#171410] rounded-full text-xs font-sans font-semibold hover:opacity-90 disabled:opacity-40 transition-opacity cursor-pointer"
              >
                {isSendingReply
                  ? isAmharic
                    ? 'በመላክ ላይ...'
                    : 'Posting...'
                  : isAmharic
                  ? 'መልስ ላክ'
                  : 'Reply'}
              </button>
            </div>
          </form>
        )}
      </div>

      {comment.replies && comment.replies.length > 0 && (
        collapsed ? (
          <button
            type="button"
            onClick={() => setCollapsed(false)}
            className="mt-3 ml-9 inline-flex items-center gap-1.5 text-xs font-sans text-[#dfba69] hover:underline cursor-pointer"
          >
            <span className="material-symbols-outlined text-[14px]">unfold_more</span>
            <span>
              {isAmharic
                ? `${childCount} ምላሾችን አሳይ`
                : `Show ${childCount} ${childCount === 1 ? 'reply' : 'replies'}`}
            </span>
          </button>
        ) : (
          <div className="relative mt-4 pl-4 sm:pl-5 ml-3.5 space-y-4">
            <button
              type="button"
              onClick={() => setCollapsed(true)}
              aria-label={isAmharic ? 'ምላሾችን ሰብስብ' : 'Collapse thread'}
              title={isAmharic ? 'ምላሾችን ሰብስብ' : 'Collapse thread'}
              className="group/rail absolute left-0 top-0 bottom-0 w-3 -ml-1.5 flex justify-center cursor-pointer"
            >
              <span className="w-[1.5px] h-full bg-stone-500/25 group-hover/rail:bg-[#dfba69] transition-colors" />
            </button>

            {comment.replies.map((child) => (
              <SeminarCommentNode
                key={child.id}
                comment={child}
                depth={depth + 1}
                currentUser={currentUser}
                activeReplyId={activeReplyId}
                onSetActiveReplyId={onSetActiveReplyId}
                onSubmitNestedReply={onSubmitNestedReply}
                onToggleLike={onToggleLike}
                onSaveEdit={onSaveEdit}
                onDelete={onDelete}
                onHide={onHide}
              />
            ))}
          </div>
        )
      )}
    </div>
  );
};

export const ColloquiumView: React.FC<ColloquiumViewProps> = ({
  book,
  seminarPostId: propSeminarPostId,
  currentUser,
  comments = [],
  onBack,
  onNavigate,
  onShowToast,
}) => {
  const { isAmharic } = useLanguage();
  const queryClient = useQueryClient();

  const [activeReplyId, setActiveReplyId] = useState<string | null>(null);
  const [composerOpen, setComposerOpen] = useState(false);
  const [reflectionInput, setReflectionInput] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [sortOrder, setSortOrder] = useState<'newest' | 'top'>('newest');
  const [showGuideDetails, setShowGuideDetails] = useState(false);

  const mainComposerRef = useRef<HTMLTextAreaElement>(null);

  const seminarPostKey = ['book-seminar-post', book?.id] as const;

  const { data: fetchedSeminarPostId = null } = useQuery({
    queryKey: seminarPostKey,
    queryFn: () => getBookSeminarPostId(book!.id),
    enabled: Boolean(book?.id && !propSeminarPostId),
    staleTime: 60_000,
  });

  const activeSeminarPostId = propSeminarPostId ?? fetchedSeminarPostId;
  const threadKey = ['discussion-thread', activeSeminarPostId, currentUser?.id] as const;

  const { data: threadData = [], isPending: isThreadPending } = useQuery({
    queryKey: threadKey,
    queryFn: () => loadThreadRepliesWithAuthors(activeSeminarPostId!, currentUser?.id || undefined),
    enabled: Boolean(activeSeminarPostId),
    staleTime: 30_000,
  });

  const deleteReplyMutation = useMutation({
    mutationFn: (replyId: string) => deleteDiscussionReply(replyId, currentUser!.id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: threadKey });
      onShowToast(isAmharic ? 'ምላሹ ተሰርዟል' : 'Reflection deleted');
    },
    onError: (error: any) => {
      onShowToast(error?.message || 'Could not delete reflection.');
    },
  });

  const resolvedComments = useMemo<DialecticComment[]>(() => {
    if (!activeSeminarPostId) return comments;

    const byParent = new Map<string, typeof threadData>();
    threadData.forEach((reply) => {
      const parentKey = reply.parent_id || activeSeminarPostId;
      byParent.set(parentKey, [...(byParent.get(parentKey) ?? []), reply]);
    });

    const buildTree = (parentId: string, depth = 0): DialecticComment[] =>
      (byParent.get(parentId) ?? [])
        .filter((reply) => !reply.deleted_at || (byParent.get(reply.id)?.length ?? 0) > 0)
        .map((reply, idx) => {
          const isDeleted = Boolean(reply.deleted_at);
          return {
            id: reply.id,
            authorId: reply.author_id ?? null,
            author: isDeleted ? '[deleted]' : reply.author?.name || 'Reader',
            role: 'Member',
            timeLocation: formatEditorialDate(reply.created_at),
            thesisTag: depth === 0 ? `Response #${idx + 1}` : 'Reply',
            avatar: isDeleted ? '' : reply.author?.avatar_url || '',
            assents: reply.like_count || 0,
            userAssented: Boolean(reply.userLiked),
            content: [isDeleted ? '[deleted]' : reply.content],
            replies: buildTree(reply.id, depth + 1),
          };
        });

    const roots = buildTree(activeSeminarPostId);
    if (sortOrder === 'top') {
      return [...roots].sort((a, b) => (b.assents || 0) - (a.assents || 0));
    }
    return [...roots].reverse();
  }, [activeSeminarPostId, comments, threadData, sortOrder]);

  const totalContributions = countAllContributions(resolvedComments);

  const handleOpenMainComposer = () => {
    setComposerOpen(true);
    setActiveReplyId(null);
    setTimeout(() => mainComposerRef.current?.focus(), 40);
  };

  const handleSubmitTopLevel = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = reflectionInput.trim();
    if (!trimmed || isSubmitting) return;

    if (!currentUser?.id) {
      onShowToast('You must be signed in to post a reflection.');
      return;
    }

    setIsSubmitting(true);
    try {
      const postId = activeSeminarPostId ?? (book?.id ? await getBookSeminarPostId(book.id) : null);
      if (!postId) {
        onShowToast(
          isAmharic
            ? 'የዚህ መጽሐፍ የሴሚናር ውይይት ገና አልተፈጠረም።'
            : 'The seminar thread for this book has not been created yet.',
        );
        return;
      }

      await createReply(currentUser.id, postId, trimmed);
      await queryClient.invalidateQueries({ queryKey: ['discussion-thread', postId] });
      setReflectionInput('');
      setComposerOpen(false);
      onShowToast('Reflection posted to seminar');
    } catch (error: any) {
      onShowToast(error?.message || 'Could not post reflection.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSubmitNestedReply = async (parentId: string, content: string) => {
    if (!currentUser?.id) {
      onShowToast('You must be signed in to reply.');
      return;
    }
    try {
      await createReply(currentUser.id, parentId, content);
      await queryClient.invalidateQueries({ queryKey: threadKey });
      onShowToast('Reply posted');
    } catch (error: any) {
      onShowToast(error?.message || 'Could not post reply.');
      throw error;
    }
  };

  const handleSaveEdit = async (commentId: string, newContent: string) => {
    if (!currentUser?.id) {
      onShowToast('You must be signed in to edit a reflection.');
      return;
    }
    try {
      await updateDiscussionReply(commentId, currentUser.id, newContent);
      await queryClient.invalidateQueries({ queryKey: threadKey });
      onShowToast(isAmharic ? 'ምላሹ ተሻሽሏል' : 'Reflection updated');
    } catch (error: any) {
      onShowToast(error?.message || 'Could not update reflection.');
      throw error;
    }
  };

  const handleDelete = async (commentId: string) => {
    if (!currentUser?.id) {
      onShowToast('You must be signed in to delete a reflection.');
      return;
    }
    await deleteReplyMutation.mutateAsync(commentId);
  };

  // Admin only: hide a reflection from other readers (restorable from the
  // Admin Dashboard). The database rejects this for anyone who is not an admin.
  const handleHide = async (commentId: string) => {
    if (currentUser?.role !== 'admin') return;
    try {
      await setDiscussionPostHidden(commentId, true);
      await queryClient.invalidateQueries({ queryKey: threadKey });
      onShowToast(isAmharic ? 'ምላሹ ተደብቋል' : 'Reflection hidden');
    } catch (error: any) {
      onShowToast(error?.message || 'Could not hide reflection.');
      throw error;
    }
  };

  const handleToggleLike = async (commentId: string, currentlyLiked: boolean) => {
    if (!currentUser?.id) {
      onShowToast('You must be signed in to like a reflection.');
      return;
    }
    try {
      await toggleReplyLike(commentId, currentUser.id, currentlyLiked);
      await queryClient.invalidateQueries({ queryKey: threadKey });
    } catch (error: any) {
      onShowToast(error?.message || 'Could not update like.');
    }
  };

  const thesisTitle = book ? `Reading ${book.title}` : 'Book Seminar';
  const thesisSubtitle = book ? `By ${book.author_name}` : 'A shared discussion of the text';
  const narrativeText = book?.description
    ? [book.description]
    : ['This seminar brings together readers of this text to discuss its themes and arguments.'];

  return (
    <div className="flex flex-col min-h-screen bg-theme-app text-theme-body pt-16 pb-20 transition-colors duration-200">
      <div className="sticky top-16 z-30 bg-theme-surface/95 backdrop-blur-xs border-b border-theme">
        <div className="max-w-4xl xl:max-w-5xl mx-auto w-full px-4 sm:px-6 lg:px-8 py-2.5 flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => (onBack ? onBack() : onNavigate('colloquium'))}
            className="inline-flex items-center gap-2 text-xs sm:text-sm font-sans text-theme-muted hover:text-[#dfba69] transition-colors cursor-pointer group shrink-0"
          >
            <svg
              className="w-4 h-4 transition-transform group-hover:-translate-x-0.5"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
              strokeWidth={1.65}
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M10.5 19.5L3 12m0 0l7.5-7.5M3 12h18"
              />
            </svg>
            <span>{isAmharic ? 'ሁሉም ሴሚናሮች' : 'All seminars'}</span>
          </button>

          <div className="flex items-center gap-2.5 min-w-0">
            {book?.title && (
              <span className="hidden sm:inline font-serif text-xs sm:text-sm text-theme-main font-semibold truncate">
                {book.title}
              </span>
            )}

            <button
              type="button"
              onClick={() => onNavigate('book-detail')}
              className="inline-flex items-center gap-1.5 text-xs font-sans text-theme-muted hover:text-theme-main px-2.5 py-1.5 rounded-lg border border-theme hover:bg-theme-subtle transition-colors cursor-pointer shrink-0"
            >
              <span className="material-symbols-outlined text-[15px] text-[#dfba69]">menu_book</span>
              <span>{isAmharic ? 'ስለ መጽሐፉ' : 'About book'}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                navigator.clipboard?.writeText(window.location.href);
                onShowToast(isAmharic ? 'አገናኙ ተገልብጧል' : 'Seminar link copied');
              }}
              className="w-8 h-8 flex items-center justify-center rounded-full text-theme-muted hover:text-theme-main hover:bg-theme-subtle transition-colors cursor-pointer shrink-0"
              title={isAmharic ? 'አገናኝ ገልብጥ' : 'Share seminar'}
            >
              <span className="material-symbols-outlined text-[17px]">share</span>
            </button>
          </div>
        </div>
      </div>

      <div className="max-w-4xl xl:max-w-5xl mx-auto w-full px-4 sm:px-6 lg:px-8 pt-5 sm:pt-7 flex flex-col gap-6">
        <article className="bg-theme-surface rounded-2xl p-6 sm:p-8 border border-[#c8a256]/25 shadow-sm flex flex-col gap-4">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <span className="text-[11px] font-sans font-semibold uppercase tracking-wider text-[#dfba69]">
              {isAmharic ? 'የመጽሐፍ ሴሚናር' : 'Text Seminar'}
            </span>

            <button
              type="button"
              onClick={() => setShowGuideDetails((prev) => !prev)}
              className="inline-flex items-center gap-1 text-xs font-sans text-theme-muted hover:text-[#dfba69] transition-colors cursor-pointer"
            >
              <span className="material-symbols-outlined text-[15px]">info</span>
              <span>{isAmharic ? 'እንዴት ይሰራል?' : 'How seminars work'}</span>
            </button>
          </div>

          {showGuideDetails && (
            <div className="rounded-xl bg-theme-app/50 border border-stone-500/20 p-3.5 text-xs font-sans text-theme-muted leading-relaxed">
              {isAmharic
                ? 'ይህ ሴሚናር በአንድ መጽሐፍ ላይ ያተኮረ የንባብ ውይይት ነው። የራስዎን ግንዛቤ ያጋሩ ወይም በሌሎች አንባቢዎች ሃሳብ ላይ ይወያዩ።'
                : 'A focused reading room dedicated to this volume. Share your own textual reflection or reply directly to fellow readers to build a thread.'}
            </div>
          )}

          <div>
            <h1 className="font-serif text-[26px] sm:text-[32px] font-bold text-theme-main leading-[1.18] tracking-tight">
              {thesisTitle}
            </h1>
            <p className="text-sm font-serif text-theme-muted mt-1">{thesisSubtitle}</p>
          </div>

          <div className="space-y-3 font-serif text-[15px] sm:text-[16px] text-theme-body/90 leading-relaxed">
            {narrativeText.map((p, idx) => (
              <p key={idx}>{p}</p>
            ))}

            <p className="font-semibold text-theme-main italic pt-1">
              {isAmharic ? 'የውይይት ጥያቄ፡' : 'Colloquium Question:'} What did you find most striking in this text?
            </p>
          </div>

          <div className="pt-4 mt-1 border-t border-stone-500/20 flex items-center justify-between gap-4 flex-wrap text-xs sm:text-sm font-sans">
            <div className="inline-flex items-center gap-1.5 text-theme-muted">
              <span className="material-symbols-outlined text-[16px] text-[#dfba69]">
                chat_bubble_outline
              </span>
              <span>
                {totalContributions}{' '}
                {isAmharic
                  ? 'አስተያየቶች'
                  : totalContributions === 1
                  ? 'reflection'
                  : 'reflections'}
              </span>
            </div>

            <button
              type="button"
              onClick={handleOpenMainComposer}
              className="px-4 py-1.5 rounded-full bg-[#dfba69] text-[#171410] font-semibold text-xs sm:text-[13px] hover:opacity-90 active:scale-[0.98] transition-all cursor-pointer shadow-xs"
            >
              {isAmharic ? 'አስተያየት ጻፍ' : 'Write a reflection'}
            </button>
          </div>
        </article>

        <section className="flex flex-col gap-4">
          <div className="flex items-center justify-between pb-1">
            <h2 className="font-serif font-bold text-xl sm:text-[22px] text-theme-main flex items-baseline gap-2.5">
              <span>{isAmharic ? 'የሴሚናር ውይይት' : 'Seminar Discussion'}</span>
              <span className="text-sm font-sans font-normal text-theme-muted">
                {totalContributions}
              </span>
            </h2>

            {resolvedComments.length > 1 && (
              <div className="flex items-center gap-1 text-xs font-sans">
                <button
                  type="button"
                  onClick={() => setSortOrder('newest')}
                  className={`px-3 py-1 rounded-full border transition-colors cursor-pointer ${
                    sortOrder === 'newest'
                      ? 'bg-[#362c1b] text-[#dfba69] border-[#c8a256]/40 font-medium'
                      : 'border-transparent text-theme-muted hover:text-theme-main'
                  }`}
                >
                  {isAmharic ? 'አዲስ' : 'Newest'}
                </button>
                <button
                  type="button"
                  onClick={() => setSortOrder('top')}
                  className={`px-3 py-1 rounded-full border transition-colors cursor-pointer ${
                    sortOrder === 'top'
                      ? 'bg-[#362c1b] text-[#dfba69] border-[#c8a256]/40 font-medium'
                      : 'border-transparent text-theme-muted hover:text-theme-main'
                  }`}
                >
                  {isAmharic ? 'ተወዳጅ' : 'Top'}
                </button>
              </div>
            )}
          </div>

          {composerOpen && (
            <form
              onSubmit={(e) => void handleSubmitTopLevel(e)}
              className="rounded-2xl bg-theme-surface border border-[#c8a256]/40 p-4 sm:p-5 flex flex-col gap-3"
            >
              <div className="flex items-start gap-3">
                <AvatarBadge
                  src={currentUser?.avatar}
                  name={currentUser?.name || 'Reader'}
                  sizeClass="w-7 h-7"
                />
                <textarea
                  ref={mainComposerRef}
                  rows={4}
                  maxLength={2500}
                  value={reflectionInput}
                  onChange={(e) => setReflectionInput(e.target.value)}
                  onKeyDown={(e) => {
                    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                      e.preventDefault();
                      void handleSubmitTopLevel(e);
                    } else if (e.key === 'Escape') {
                      setComposerOpen(false);
                      setReflectionInput('');
                    }
                  }}
                  placeholder={
                    isAmharic
                      ? 'ስለዚህ መጽሐፍ ያለዎትን ግንዛቤ፣ ጥቅስ ወይም ጥያቄ ያጋሩ...'
                      : 'Share your perspective, textual reflection, or question...'
                  }
                  className="w-full text-sm sm:text-[15px] bg-transparent text-theme-main placeholder:text-theme-muted focus:outline-none font-serif resize-y"
                />
              </div>

              <div className="flex items-center justify-between pt-2.5 border-t border-stone-500/20 pl-10">
                <span className="text-[11px] font-sans text-theme-muted">
                  {reflectionInput.length}/2500
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setComposerOpen(false);
                      setReflectionInput('');
                    }}
                    className="px-3 py-1.5 text-xs font-sans text-theme-muted hover:text-theme-main cursor-pointer"
                  >
                    {isAmharic ? 'ሰርዝ' : 'Cancel'}
                  </button>
                  <button
                    type="submit"
                    disabled={!reflectionInput.trim() || isSubmitting}
                    className="px-4 py-1.5 rounded-full text-xs font-sans font-semibold bg-[#dfba69] text-[#171410] hover:opacity-90 disabled:opacity-40 transition-opacity cursor-pointer"
                  >
                    {isSubmitting
                      ? isAmharic
                        ? 'በመላክ ላይ...'
                        : 'Posting...'
                      : isAmharic
                      ? 'አስተያየት ላክ'
                      : 'Post reflection'}
                  </button>
                </div>
              </div>
            </form>
          )}

          {isThreadPending && activeSeminarPostId ? (
            <div className="space-y-3 animate-pulse">
              <div className="h-24 rounded-2xl bg-theme-surface border border-[#c8a256]/15" />
              <div className="h-24 rounded-2xl bg-theme-surface border border-[#c8a256]/15" />
            </div>
          ) : resolvedComments.length === 0 ? (
            <div className="text-center py-10 bg-theme-surface rounded-2xl border border-[#c8a256]/15 px-4">
              <span className="material-symbols-outlined text-theme-muted/50 text-3xl">forum</span>
              <p className="text-sm font-serif font-bold text-theme-main mt-2">
                {isAmharic ? 'እስካሁን ምንም አስተያየት የለም' : 'No reflections yet'}
              </p>
              <p className="text-xs font-sans text-theme-muted mt-1 max-w-sm mx-auto">
                {isAmharic
                  ? 'የመጀመሪያውን ግንዛቤ በማጋራት ውይይቱን ይጀምሩ።'
                  : 'Start the seminar conversation by sharing your first reflection on this volume.'}
              </p>
              {!composerOpen && (
                <button
                  type="button"
                  onClick={handleOpenMainComposer}
                  className="mt-4 px-4 py-1.5 rounded-full bg-[#362c1b] text-[#dfba69] border border-[#c8a256]/40 text-xs font-sans font-semibold hover:bg-[#362c1b]/80 transition-colors cursor-pointer"
                >
                  {isAmharic ? 'አስተያየት ጻፍ' : 'Write a reflection'}
                </button>
              )}
            </div>
          ) : (
            <div className="flex flex-col gap-4">
              {resolvedComments.map((comment) => (
                <SeminarCommentNode
                  key={comment.id}
                  comment={comment}
                  depth={0}
                  currentUser={currentUser}
                  activeReplyId={activeReplyId}
                  onSetActiveReplyId={setActiveReplyId}
                  onSubmitNestedReply={handleSubmitNestedReply}
                  onToggleLike={handleToggleLike}
                  onSaveEdit={handleSaveEdit}
                  onDelete={handleDelete}
                  onHide={handleHide}
                />
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
};