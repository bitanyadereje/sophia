import React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, EyeOff, Loader2 } from 'lucide-react';
import {
  HiddenDiscussionPost,
  loadHiddenDiscussionPosts,
  setDiscussionPostHidden,
} from '../../discussions/services/discussion.service';

export const hiddenPostsKey = ['admin-hidden-posts'] as const;

interface Props {
  enabled: boolean;
  onShowToast: (message: string) => void;
}

const kindLabel = (post: HiddenDiscussionPost): string => {
  if (!post.parent_id) return post.book_id ? 'Book seminar' : 'Discussion';
  return 'Reply';
};

const formatDate = (iso: string): string => {
  const parsed = new Date(iso);
  return Number.isNaN(parsed.getTime())
    ? ''
    : parsed.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
};

/** Hidden discussion posts and replies, with a way to restore them. */
export const ModerationPanel: React.FC<Props> = ({ enabled, onShowToast }) => {
  const queryClient = useQueryClient();

  const hiddenQuery = useQuery({
    queryKey: hiddenPostsKey,
    queryFn: loadHiddenDiscussionPosts,
    enabled,
    // Posts are hidden from the reader views, so always refetch on open.
    staleTime: 0,
    refetchOnMount: 'always',
  });

  const unhideMutation = useMutation({
    mutationFn: (postId: string) => setDiscussionPostHidden(postId, false),
    onSuccess: (_data, postId) => {
      queryClient.setQueryData<HiddenDiscussionPost[]>(hiddenPostsKey, (old) =>
        (old ?? []).filter((post) => post.id !== postId),
      );
      // Readers' feeds and threads should show the post again.
      void queryClient.invalidateQueries({ queryKey: ['discussion-feed'] });
      void queryClient.invalidateQueries({ queryKey: ['discussion-thread'] });
      onShowToast('Post restored. Readers can see it again.');
    },
    onError: (error: Error) => onShowToast(error.message || 'Could not restore the post.'),
  });

  const posts = hiddenQuery.data ?? [];

  return (
    <section className="space-y-4">
      <div>
        <h2 className="font-display text-lg text-theme-main">Hidden posts</h2>
        <p className="text-sm text-theme-muted">
          Discussions and replies an admin has hidden. Only their authors and admins can see them.
          Restore a post to make it visible to everyone again.
        </p>
      </div>

      <div className="rounded-2xl border border-theme bg-theme-surface overflow-hidden">
        {hiddenQuery.isPending ? (
          <div className="p-12 flex items-center justify-center gap-2 text-sm text-theme-muted">
            <Loader2 className="w-4 h-4 animate-spin" /> Loading hidden posts…
          </div>
        ) : hiddenQuery.isError ? (
          <div className="p-12 text-center space-y-3">
            <p className="text-sm text-theme-main">Could not load hidden posts.</p>
            <button
              type="button"
              onClick={() => void hiddenQuery.refetch()}
              className="rounded-lg border border-theme px-3 py-1.5 text-xs font-semibold text-theme-main hover:bg-theme-subtle"
            >
              Retry
            </button>
          </div>
        ) : posts.length === 0 ? (
          <div className="p-12 text-center space-y-2">
            <CheckCircle2 className="w-7 h-7 text-emerald-500 mx-auto" />
            <p className="font-display text-sm text-theme-main">Nothing hidden</p>
            <p className="text-xs text-theme-muted">
              Use “Hide” on a discussion or reply to take it out of readers' view.
            </p>
          </div>
        ) : (
          <ul className="divide-y divide-theme max-h-[68vh] overflow-y-auto">
            {posts.map((post) => {
              const restoring = unhideMutation.isPending && unhideMutation.variables === post.id;
              return (
                <li key={post.id} className="p-4 sm:p-5 flex flex-col sm:flex-row gap-3 sm:items-start">
                  <div className="flex-1 min-w-0 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-theme-muted">
                      <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/10 text-amber-500 px-2 py-0.5 font-semibold">
                        <EyeOff className="w-3 h-3" /> {kindLabel(post)}
                      </span>
                      <span className="font-semibold text-theme-main">
                        {post.author?.name || 'Reader'}
                      </span>
                      {post.author?.username && <span>@{post.author.username}</span>}
                      <span>· {formatDate(post.created_at)}</span>
                    </div>
                    {post.title && (
                      <p className="font-display text-sm text-theme-main">{post.title}</p>
                    )}
                    <p className="text-sm text-theme-body whitespace-pre-line line-clamp-4 break-words">
                      {post.content}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={restoring}
                    onClick={() => unhideMutation.mutate(post.id)}
                    className="self-start shrink-0 rounded-xl border border-theme px-4 py-2 text-sm font-semibold text-theme-main hover:bg-theme-subtle disabled:opacity-50"
                  >
                    {restoring ? 'Restoring…' : 'Restore'}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
};
