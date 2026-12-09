import type { QueryClient } from '@tanstack/react-query';

// First element of every React Query key that holds data belonging to the signed-in user.
const USER_SCOPED_QUERY_KEYS = new Set([
  'profile',
  'profile-contributions',
  'auth-identities',
  'library',
  'notes',
  'my-reading-paths',
  'active-reading-path',
  'bookmarks',
  'discussion-thread-likes',
  'book-marginalia',
  'admin-users',
  'admin-books',
  'admin-paths',
  'admin-path-stops',
]);

/** Remove every cached query that is specific to a user (call on sign-out). */
export function clearUserScopedCache(queryClient: QueryClient): void {
  queryClient.removeQueries({
    predicate: (query) => USER_SCOPED_QUERY_KEYS.has(String(query.queryKey[0])),
  });
}