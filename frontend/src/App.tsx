import React, { useState, useEffect, useRef } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocation, useNavigate, matchPath } from 'react-router-dom';
import { ScreenId, UserProfile, DialecticComment, Question, Review, ThemeMode } from './types';
import { Header } from './components/Header';
import { BottomNav } from './components/BottomNav';
import { HomeFeedView } from './components/HomeFeedView';
import { LandingView } from './components/LandingView';
import { AuthModal } from './components/AuthModal';
import { SetNewPasswordModal } from '../src/components/SetNewPasswordModal';
import { SignInPrompt } from '../src/components/SignInPrompt';
import { SearchModal } from './components/SearchModal';
import { BookDetailView, BookDiscussionsDirectory, findOrCreateBook, loadBooks } from './features/books';
import { ColloquiumView, DiscussionsView } from './features/discussions';
import { PathsView } from './features/reading-paths';
import { ReviewsView, createReview, deleteReview, mapReviewMutationError, ReviewDetailView, updateReview } from './features/reviews';
import { loadProfile, ProfileView, updateProfile, uploadAvatar } from './features/profile';
import { SavedView } from './features/saved';
import { NotesView } from './features/notes/components/NotesView';
import { loadNotes } from './features/notes/notes.service';
import { supabase } from './lib/supabase';
import { clearUserScopedCache } from '../src/lib/authCache';
import { AdminDashboard } from './features/admin';
import { loadUserLibrary } from './features/library/library.service';
import { loadActiveUserPath } from './features/reading-paths/path.service';

// ============================================================
// URL <-> screen mapping
// ============================================================
const SCREEN_PATHS: Partial<Record<ScreenId, string>> = {
  home: '/',
  library: '/library',
  bookmarks: '/bookmarks',
  discussions: '/discussions',
  colloquium: '/book-discussions',
  paths: '/paths',
  reviews: '/reviews',
  notes: '/notes',
  profile: '/profile',
};

function parseLocation(pathname: string): { screen: ScreenId; id: string | null } {
  const seminar = matchPath('/books/:id/discussion', pathname);
  if (seminar) return { screen: 'seminar', id: seminar.params.id ?? null };

  const book = matchPath('/books/:id', pathname);
  if (book) return { screen: 'book-detail', id: book.params.id ?? null };

  const path = matchPath('/paths/:id', pathname);
  if (path) return { screen: 'path-detail', id: path.params.id ?? null };

  const review = matchPath('/reviews/:id', pathname);
  if (review) return { screen: 'review-detail', id: review.params.id ?? null };

  const discussion = matchPath('/discussions/:id', pathname);
  if (discussion) return { screen: 'discussions', id: discussion.params.id ?? null };

  const entry = Object.entries(SCREEN_PATHS).find(([, p]) => p === pathname);
  return { screen: (entry?.[0] as ScreenId) ?? 'home', id: null };
}

// ============================================================
// Empty defaults
// ============================================================
const INITIAL_USER: UserProfile = {
  id: '',
  name: '',
  title: '',
  location: '',
  memberSince: '',
  avatar: '',
  booksRead: 0,
  notesCount: 0,
  dayStreak: 0,
  goalTarget: 0,
  topics: []
};
const INITIAL_COLLOQUIUM_COMMENTS: DialecticComment[] = [];
const INITIAL_QUESTIONS: Question[] = [];
const EMPTY_REVIEWS: Review[] = [];

export const App: React.FC = () => {
  const queryClient = useQueryClient();

  // --- ROUTING (URL is the source of truth) ---
  const navigate = useNavigate();
  const location = useLocation();
  const { screen: currentScreen, id: routeId } = parseLocation(location.pathname);

  const isAdminRoute = location.pathname === '/admin';
  const selectedBookId =
    routeId && (currentScreen === 'book-detail' || currentScreen === 'seminar') ? routeId : '';
  const selectedPathId = currentScreen === 'path-detail' ? routeId : null;
  const selectedReviewId = currentScreen === 'review-detail' ? routeId : null;
  const targetQuestionId = currentScreen === 'discussions' ? routeId : null;

  // --- GLOBAL STATE (Auth, Theme) ---
  const [theme, setTheme] = useState<ThemeMode>(INITIAL_USER.themePreference || 'dark');
  const [authUserId, setAuthUserId] = useState<string | null>(null);
  const [isAuthLoading, setIsAuthLoading] = useState(true);

  // --- GLOBAL UI STATE ---
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [isAuthOpen, setIsAuthOpen] = useState(false);
  const [authDefaultMode, setAuthDefaultMode] = useState<'signin' | 'signup'>('signin');
  const [isRecoveryOpen, setIsRecoveryOpen] = useState(false);

  const openAuth = (mode: 'signin' | 'signup' = 'signin') => {
    setAuthDefaultMode(mode);
    setIsAuthOpen(true);
  };

  // --- TARGETS (not part of the URL) ---
  const [targetReviewId, setTargetReviewId] = useState<string | null>(null);

  // --- SERVER DATA VIA TANSTACK QUERY (Deduplicated & Cached) ---
  const { data: books = [] } = useQuery({
    queryKey: ['books'],
    queryFn: loadBooks,
  });

  const { data: loadedProfile, isPending: isProfilePending } = useQuery({
    queryKey: ['profile', authUserId],
    queryFn: () => loadProfile(authUserId!),
    enabled: Boolean(authUserId),
  });

  const { data: homeLibrary = [] } = useQuery({
    queryKey: ['library', authUserId],
    queryFn: () => loadUserLibrary(authUserId!),
    enabled: Boolean(authUserId),
  });

  const { data: activePath = null } = useQuery({
    queryKey: ['active-reading-path', authUserId, homeLibrary],
    queryFn: () => loadActiveUserPath(authUserId!, homeLibrary),
    enabled: Boolean(authUserId),
  });

  const detailReviewId = selectedReviewId || targetReviewId;

  const { data: selectedReview } = useQuery({
    queryKey: ['review', detailReviewId],
    queryFn: async () => {
      const cachedFeed = queryClient.getQueryData<{ pages: Array<{ reviews: Review[] }> }>(['reviews-feed']);
      const fromCache = cachedFeed?.pages
        .flatMap((page) => page.reviews)
        .find((r) => r.id === detailReviewId);
      if (fromCache) return fromCache;

      const { data, error } = await supabase
        .from('reviews')
        .select('*')
        .eq('id', detailReviewId!)
        .single();
      if (error) throw error;
      return data as Review;
    },
    enabled: currentScreen === 'review-detail' && Boolean(detailReviewId),
  });

  const user: UserProfile = loadedProfile
    ? { ...INITIAL_USER, ...loadedProfile, themePreference: theme }
    : { ...INITIAL_USER, themePreference: theme };

  const isAdmin = user.role === 'admin';
  const canCreateReadingPaths = Boolean(authUserId);
  const isGuestLanding = !isAdminRoute && !isAuthLoading && !authUserId && currentScreen === 'home';
  // Admin gate must wait for both the session and the profile (role) before deciding.
  const isAdminAccessLoading = isAuthLoading || (Boolean(authUserId) && isProfilePending);
  // Screens that only make sense for a signed-in user.
  const requiresAuth = ['library', 'notes', 'bookmarks', 'profile'].includes(currentScreen);
  const showAuthGate = !isAdminRoute && requiresAuth && !isAuthLoading && !authUserId;

  const selectedBook = books.find((b) => b.id === selectedBookId);

  // --- FEATURE STATE ---
  const [questions] = useState<Question[]>(INITIAL_QUESTIONS);
  const [colloquiumComments, setColloquiumComments] = useState<DialecticComment[]>(INITIAL_COLLOQUIUM_COMMENTS);

  const showToast = (msg: string) => setToastMessage(msg);

  // --- BROWSER SIDE EFFECTS (Auth listener, Theme DOM, Toast timer, Scroll) ---
  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session }, error }) => {
      if (error) console.error('Failed to load auth session:', error);
      setAuthUserId(session?.user?.id ?? null);
      setIsAuthLoading(false);
    });

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      const userId = session?.user?.id ?? null;
      setAuthUserId(userId);
      setIsAuthLoading(false);
      if (event === 'PASSWORD_RECOVERY') {
        setIsRecoveryOpen(true);
      }
      if (!userId) {
        clearUserScopedCache(queryClient);
      }
    });

    return () => {
      subscription.unsubscribe();
    };
  }, [queryClient]);

  // Scroll to top whenever the screen changes (replaces the per-handler scrollTo calls)
  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [location.pathname]);

  const leaveAdmin = () => {
    navigate('/');
  };

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  const handleSetTheme = (newTheme: ThemeMode) => {
    setTheme(newTheme);
    if (authUserId) {
      queryClient.setQueryData(['profile', authUserId], (prev: UserProfile | undefined) =>
        prev ? { ...prev, themePreference: newTheme } : prev
      );
    }
  };

  useEffect(() => {
    if (toastMessage) {
      const timer = setTimeout(() => setToastMessage(null), 3200);
      return () => clearTimeout(timer);
    }
  }, [toastMessage]);

  // --- NAVIGATION HANDLERS ---
  // Go back to the real previous history entry, or home if the user landed here directly.
  const returnToPreviousScreen = () => {
    if (location.key !== 'default') navigate(-1);
    else navigate('/', { replace: true });
  };

  // Detail screens (book-detail, path-detail, review-detail, seminar) are reached through
  // the select handlers below, so they have no entry in SCREEN_PATHS and do nothing here.
  // Set briefly when a specific discussion was just selected, so a follow-up
  // onNavigate('discussions') call from a child doesn't send the user to the list.
  const pendingDiscussionRef = useRef<string | null>(null);

  const handleNavigate = (screen: ScreenId) => {
    if (screen === 'discussions' && pendingDiscussionRef.current) return;
    if (screen === 'reviews') setTargetReviewId(null);
    const path = SCREEN_PATHS[screen];
    if (path && path !== location.pathname) navigate(path);
  };

  const handleNavigateToDiscussion = (questionId: string) => {
    navigate(`/discussions/${questionId}`);
  };

  const handleSelectDiscussion = (questionId: string) => {
    pendingDiscussionRef.current = questionId;
    window.setTimeout(() => {
      pendingDiscussionRef.current = null;
    }, 500);
    navigate(`/discussions/${questionId}`);
  };

  const handleNavigateToReview = (reviewId: string) => {
    navigate(`/reviews/${reviewId}`);
  };

  const handleSelectReview = (reviewId: string) => {
    navigate(`/reviews/${reviewId}`);
  };

  const handleSelectBook = (bookId: string) => {
    navigate(`/books/${bookId}`);
  };

  const handleSelectPath = (pathId: string | null) => {
    navigate(pathId ? `/paths/${pathId}` : '/paths');
  };

  const handleOpenSeminar = (targetBookId?: string) => {
    const id = targetBookId || selectedBookId;
    if (id) navigate(`/books/${id}/discussion`);
  };

  // --- PROFILE HANDLERS ---
  const handleUpdateUser = async (updated: Partial<UserProfile>) => {
    if (!authUserId) return;
    queryClient.setQueryData(['profile', authUserId], (prev: UserProfile | undefined) =>
      prev ? { ...prev, ...updated } : prev
    );
    try {
      await updateProfile(authUserId, updated);
      await queryClient.invalidateQueries({ queryKey: ['profile', authUserId] });
    } catch (error) {
      console.error('Failed to save profile update:', error);
      showToast('Failed to save to database');
      await queryClient.invalidateQueries({ queryKey: ['profile', authUserId] });
    }
  };

  const handleAvatarUpload = async (file: File) => {
    if (!authUserId) return showToast('You must be logged in');
    try {
      const publicUrl = await uploadAvatar(authUserId, file);
      queryClient.setQueryData(['profile', authUserId], (prev: UserProfile | undefined) =>
        prev ? { ...prev, avatar: publicUrl } : prev
      );
      showToast('Profile picture updated!');
    } catch (error: any) {
      console.error('Upload failed:', error);
      showToast('Failed to upload image');
    }
  };

  const handleAuthenticated = async () => {
    const { data: { user: authUser }, error } = await supabase.auth.getUser();
    if (error) return console.error('Failed to get authenticated user:', error);
    if (authUser) {
      setAuthUserId(authUser.id);
      await queryClient.invalidateQueries({ queryKey: ['profile', authUser.id] });
    }
  };

  const handleSignOut = async () => {
    const { error } = await supabase.auth.signOut();
    if (error) return showToast('Could not sign out');
    setAuthUserId(null);
    clearUserScopedCache(queryClient);
    navigate('/', { replace: true });
    showToast('Signed out');
  };

  // --- BOOK HANDLERS ---
  const handleCreateBook = async (input: { title: string; author: string; language: string; page_count: number; coverFile?: File | null }): Promise<{ ok: boolean; bookId?: string; error?: string }> => {
    if (!authUserId) return { ok: false, error: 'You must be signed in to add a new book.' };
    try {
      const book = await findOrCreateBook(input, authUserId);
      await queryClient.invalidateQueries({ queryKey: ['books'] });
      return { ok: true, bookId: book.id };
    } catch (error) {
      console.error('[book-debug] handleCreateBook error', error);
      return { ok: false, error: error instanceof Error ? error.message : 'Could not add book.' };
    }
  };

  // --- REVIEW HANDLERS ---
  const handleAddReview = async (data: any): Promise<any> => {
    if (!authUserId) return { ok: false, error: 'You must be signed in to publish a review.' };

    try {
      let bookId = data.book_id as string | undefined;
      if (!bookId) {
        const created = await handleCreateBook({
          title: data.bookTitle,
          author: data.bookAuthor,
          language: data.language,
          page_count: data.page_count,
          coverFile: data.coverFile,
        });
        if (!created.ok || !created.bookId) throw new Error(created.error || 'Could not create the book.');
        bookId = created.bookId;
      }

      await createReview(authUserId, {
        book_id: bookId,
        title: data.reviewTitle ?? data.title ?? null,
        content: data.content,
        rating: data.rating,
        quote: data.quote || null,
        status: data.status ?? 'published',
        tags: data.tags ?? [],
      });

      await queryClient.invalidateQueries({ queryKey: ['reviews-feed'] });
      await queryClient.invalidateQueries({ queryKey: ['reviews'] });
      await queryClient.invalidateQueries({ queryKey: ['content-tag-catalog'] });
      return { ok: true };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : mapReviewMutationError(error) };
    }
  };

  const handleUpdateReview = async (id: string, updated: Partial<Review>): Promise<any> => {
    if (!authUserId) return { ok: false, error: 'You must be signed in to edit a review.' };
    try {
      await updateReview(id, authUserId, updated);
      await queryClient.invalidateQueries({ queryKey: ['reviews-feed'] });
      await queryClient.invalidateQueries({ queryKey: ['review', id] });
      await queryClient.invalidateQueries({ queryKey: ['reviews'] });
      await queryClient.invalidateQueries({ queryKey: ['content-tag-catalog'] });
      return { ok: true };
    } catch (error) {
      return { ok: false, error: mapReviewMutationError(error) };
    }
  };

  const handleDeleteReview = async (id: string): Promise<any> => {
    if (!authUserId) return { ok: false, error: 'You must be signed in to delete a review.' };
    try {
      await deleteReview(id, authUserId);
      await queryClient.invalidateQueries({ queryKey: ['reviews-feed'] });
      await queryClient.invalidateQueries({ queryKey: ['review', id] });
      await queryClient.invalidateQueries({ queryKey: ['reviews'] });
      return { ok: true };
    } catch (error) {
      return { ok: false, error: mapReviewMutationError(error) };
    }
  };

  // Shown for /books/:id URLs whose book is missing (still loading, or a bad link)
  const renderBookMissing = () =>
    books.length === 0 ? (
      <div className="p-8 text-center text-theme-body">Loading…</div>
    ) : (
      <div className="p-8 text-center text-theme-body">
        <p className="mb-4">We couldn't find that book.</p>
        <button className="underline" onClick={() => navigate('/', { replace: true })}>
          Back to home
        </button>
      </div>
    );

  return (
    <div className="min-h-screen bg-theme-app text-theme-body relative flex flex-col font-sans antialiased selection:bg-theme-accent-light selection:text-theme-accent transition-colors duration-200">

      {/* TOAST */}
      {toastMessage && (
        <div className="fixed top-20 left-1/2 -translate-x-1/2 z-[60] px-4 py-2 bg-theme-main text-theme-surface text-xs font-label-md rounded-full shadow-lg border border-theme-subtle/40 flex items-center gap-2 animate-fade-in pointer-events-none">
          <span className="w-2 h-2 rounded-full bg-theme-accent"></span>
          <span>{toastMessage}</span>
        </div>
      )}

      {!isAdminRoute && !isGuestLanding && (
        <Header
          currentScreen={currentScreen}
          onNavigate={handleNavigate}
          user={user}
          onOpenSearch={() => setIsSearchOpen(true)}
          onOpenAuth={() => openAuth()}
          onSignOut={handleSignOut}
          theme={theme}
          onSetTheme={handleSetTheme}
        />
      )}

      <main className={`flex-1 flex flex-col ${currentScreen === 'home' ? '' : 'page-typography'}`}>

        {isAdminRoute ? (
          <AdminDashboard
            userId={authUserId}
            profile={user}
            isLoading={isAdminAccessLoading}
            onOpenAuth={() => openAuth('signin')}
            onExit={leaveAdmin}
            onShowToast={showToast}
          />
        ) : <>
        {currentScreen === 'home' && !isAuthLoading && (
          isGuestLanding ? (
            <LandingView
              books={books}
              onNavigate={handleNavigate}
              onOpenAuth={openAuth}
              onNavigateToDiscussion={handleNavigateToDiscussion}
              onNavigateToReview={handleNavigateToReview}
              onSelectBook={handleSelectBook}
            />
          ) : (
            <HomeFeedView
              user={user}
              userId={authUserId}
              books={books}
              onUpdateUser={handleUpdateUser}
              onNavigate={handleNavigate}
              onSelectBook={handleSelectBook}
              onOpenSeminar={handleOpenSeminar}
              onShowToast={showToast}
              onNavigateToDiscussion={handleNavigateToDiscussion}
              onNavigateToReview={handleNavigateToReview}
              activePath={activePath}
            />
          )
        )}

        {showAuthGate && (
          <SignInPrompt onSignIn={() => openAuth('signin')} onSignUp={() => openAuth('signup')} />
        )}

        {currentScreen === 'library' && !!authUserId && (
          <SavedView
            books={books} initialTab="library" userId={authUserId}
            onSelectBook={handleSelectBook}
            onSelectDiscussion={handleSelectDiscussion}
            onSelectReview={handleSelectReview}
            onSelectPath={handleSelectPath}
            onNavigate={handleNavigate}
            onShowToast={showToast}
          />
        )}

        {currentScreen === 'discussions' && (
          <DiscussionsView
            currentUser={user}
            targetQuestionId={targetQuestionId}
            onClearTargetQuestion={() => {
              if (targetQuestionId) navigate('/discussions');
            }}
            onNavigate={handleNavigate}
            onShowToast={showToast}
          />
        )}

        {currentScreen === 'colloquium' && (
          <BookDiscussionsDirectory
            books={books}
            onSelectBook={handleSelectBook}
            onOpenSeminar={handleOpenSeminar}
            onNavigate={handleNavigate}
            onShowToast={showToast}
          />
        )}

        {currentScreen === 'book-detail' && (
          selectedBook ? (
            <BookDetailView
              book={selectedBook}
              questions={questions} reviews={EMPTY_REVIEWS} currentUser={user}
              onAddReview={handleAddReview}
              onAddReply={() => {}}
              onNavigate={handleNavigate}
              onBack={returnToPreviousScreen}
              onOpenSeminar={handleOpenSeminar}
              onShowToast={showToast}
            />
          ) : renderBookMissing()
        )}

        {currentScreen === 'seminar' && (
          selectedBook ? (
            <ColloquiumView
              book={selectedBook}
              currentUser={user}
              comments={colloquiumComments}
              onAddComment={(c) => setColloquiumComments((prev) => [...prev, c])}
              onBack={returnToPreviousScreen}
              onNavigate={handleNavigate}
              onShowToast={showToast}
            />
          ) : renderBookMissing()
        )}

        {currentScreen === 'paths' && (
          <PathsView
            isDetailView={false}
            selectedPathId={selectedPathId}
            onSelectPath={handleSelectPath}
            onNavigate={handleNavigate}
            onShowToast={showToast}
            userId={authUserId || ''}
            canCreatePaths={canCreateReadingPaths || false}
            onSelectBook={handleSelectBook}
            books={books}
            isAdmin={isAdmin}
            onCreateBook={handleCreateBook}
          />
        )}

        {currentScreen === 'path-detail' && (
          <PathsView
            isDetailView={true}
            selectedPathId={selectedPathId}
            onSelectPath={handleSelectPath}
            onNavigate={handleNavigate}
            onBack={returnToPreviousScreen}
            onShowToast={showToast}
            userId={authUserId || ''}
            canCreatePaths={canCreateReadingPaths || false}
            onSelectBook={handleSelectBook}
            books={books}
            isAdmin={isAdmin}
            onCreateBook={handleCreateBook}
          />
        )}

        {currentScreen === 'reviews' && (
          <ReviewsView
            reviews={EMPTY_REVIEWS}
            books={books}
            currentUser={user}
            authUserId={authUserId}
            targetReviewId={targetReviewId}
            onClearTargetReview={() => setTargetReviewId(null)}
            onAddReview={handleAddReview}
            onUpdateReview={handleUpdateReview}
            onDeleteReview={handleDeleteReview}
            onSelectBook={handleSelectBook}
            onSelectReview={handleSelectReview}
            onNavigate={handleNavigate}
            onShowToast={showToast}
            loadMarginalia={async (bookId) => {
              if (!authUserId || !bookId) return [];
              try {
                const notes = await loadNotes(authUserId, bookId);
                return notes
                  .filter((note) => note.content?.trim())
                  .map((note) => ({
                    id: note.id,
                    text: note.content,
                    quote: note.content,
                    citation: note.title || undefined,
                  }));
              } catch (error) {
                console.error('Failed to load marginalia for review composer:', error);
                return [];
              }
            }}
          />
        )}

        {currentScreen === 'review-detail' && selectedReview && (
          <ReviewDetailView
            review={selectedReview}
            currentUser={user}
            book={books.find((b) => b.id === selectedReview.book_id)}
            onBack={returnToPreviousScreen}
            onNavigate={handleNavigate}
            onSelectBook={handleSelectBook}
            onShowToast={showToast}
          />
        )}

        {currentScreen === 'notes' && !!authUserId && (
          <NotesView userId={authUserId} books={books} onShowToast={showToast} />
        )}

        {currentScreen === 'bookmarks' && !!authUserId && (
          <SavedView
            books={books} initialTab="bookmarks" userId={authUserId}
            onSelectBook={handleSelectBook}
            onSelectDiscussion={handleSelectDiscussion}
            onSelectReview={handleSelectReview}
            onSelectPath={handleSelectPath}
            onNavigate={handleNavigate}
            onShowToast={showToast}
          />
        )}

        {currentScreen === 'profile' && !!authUserId && (
          <ProfileView
            user={user}
            onUpdateUser={handleUpdateUser}
            onAvatarUpload={handleAvatarUpload}
            onNavigate={handleNavigate}
            onSignOut={handleSignOut}
            onShowToast={showToast}
            theme={theme}
            onSetTheme={handleSetTheme}
          />
        )}
        </>}
      </main>

      {!isAdminRoute && !isGuestLanding && (
        <BottomNav
          currentScreen={currentScreen}
          onNavigate={handleNavigate}
          theme={theme}
        />
      )}

      {!isAdminRoute && (
        <SearchModal
          isOpen={isSearchOpen}
          onClose={() => setIsSearchOpen(false)}
          books={books} questions={questions} authUserId={authUserId}
          onNavigate={handleNavigate}
        />
      )}

      <AuthModal
        isOpen={isAuthOpen}
        defaultMode={authDefaultMode}
        onClose={() => setIsAuthOpen(false)}
        onRequestOpen={() => openAuth('signin')}
        onAuthenticated={handleAuthenticated}
        onShowToast={showToast}
      />

      <SetNewPasswordModal
        isOpen={isRecoveryOpen}
        onClose={() => setIsRecoveryOpen(false)}
        onShowToast={showToast}
      />
    </div>
  );
};

export default App;