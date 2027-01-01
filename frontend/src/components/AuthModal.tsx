import React, { useEffect, useRef, useState } from 'react';
import { BookOpen } from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';
import { supabase } from '../lib/supabase';

/** Turns a Supabase auth error into a short message the reader can act on. */
const friendlyAuthError = (err: unknown, isAmharic: boolean, fallback: { en: string; am: string }): string => {
  const e = err as { message?: string; status?: number } | null;
  const message = (e?.message ?? '').toLowerCase();
  const pick = (en: string, am: string) => (isAmharic ? am : en);
  if (e?.status === 429 || message.includes('rate limit') || message.includes('too many')) {
    return pick('Too many attempts. Please wait a few minutes and try again.',
                'ብዙ ሙከራዎች ተደርገዋል። እባክዎ ጥቂት ደቂቃዎች ቆይተው እንደገና ይሞክሩ።');
  }
  if (message.includes('password') && /weak|at least|characters|short/.test(message)) {
    return pick('Choose a stronger password: at least 8 characters.',
                'ጠንካራ የይለፍ ቃል ይምረጡ፤ ቢያንስ 8 ፊደላት።');
  }
  if (message.includes('email') && /invalid|validate|format/.test(message)) {
    return pick('That email address doesn’t look right. Check it and try again.',
                'የኢሜይል አድራሻው ትክክል አይመስልም። አረጋግጠው እንደገና ይሞክሩ።');
  }
  if (message.includes('provider is not enabled') || message.includes('unsupported provider')) {
    return pick('Google sign-in isn’t available right now. Use your email and password instead.',
                'በGoogle መግባት አሁን አይሰራም። በኢሜይል እና በይለፍ ቃል ይግቡ።');
  }
  if (message.includes('fetch') || message.includes('network')) {
    return pick('We couldn’t reach Atrons. Check your connection and try again.',
                'ከአትሮንስ ጋር መገናኘት አልተቻለም። ግንኙነትዎን አረጋግጠው እንደገና ይሞክሩ።');
  }
  return pick(fallback.en, fallback.am);
};

interface AuthModalProps {
  isOpen: boolean;
  /** Which tab to show each time the modal opens. Defaults to 'signin'. */
  defaultMode?: 'signin' | 'signup';
  onClose: () => void;
  /** Called when the modal needs to be shown on its own (e.g. an expired confirmation link). */
  onRequestOpen?: () => void;
  onAuthenticated: () => void;
  onShowToast: (msg: string) => void;
}

export const AuthModal: React.FC<AuthModalProps> = ({
  isOpen,
  defaultMode = 'signin',
  onClose,
  onRequestOpen,
  onAuthenticated,
  onShowToast,
}) => {
  const { isAmharic } = useLanguage();
  const t = (en: string, am: string) => (isAmharic ? am : en);
  const [authMode, setAuthMode] = useState<'signin' | 'signup'>('signin');
  const [showPassword, setShowPassword] = useState(false);

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [passphrase, setPassphrase] = useState('');
  const [covenantAccepted, setCovenantAccepted] = useState(false);

  const [loading, setLoading] = useState(false);
  const [resetLoading, setResetLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pendingEmail, setPendingEmail] = useState<string | null>(null);
  const [resendMessage, setResendMessage] = useState<string | null>(null);
  const [resendLoading, setResendLoading] = useState(false);
  const [confirmationError, setConfirmationError] = useState<string | null>(null);

  const wasOpenRef = useRef(false);

  // Pick the requested tab on open; reset every field when the modal closes.
  useEffect(() => {
    if (isOpen) {
      setAuthMode(defaultMode);
    } else if (wasOpenRef.current) {
      setShowPassword(false);
      setName('');
      setEmail('');
      setPassphrase('');
      setCovenantAccepted(false);
      setLoading(false);
      setResetLoading(false);
      setError(null);
      setPendingEmail(null);
      setResendMessage(null);
      setResendLoading(false);
      setConfirmationError(null);
    }
    wasOpenRef.current = isOpen;
  }, [isOpen, defaultMode]);

  useEffect(() => {
    if (confirmationError && isOpen) setAuthMode('signin');
  }, [confirmationError, isOpen]);

  // Close on Escape while open.
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  // If the user comes back from the OAuth provider via the back button (bfcache), the page is
  // restored with its old state, so make sure the buttons are not stuck in a loading state.
  useEffect(() => {
    const onPageShow = (e: PageTransitionEvent) => {
      if (e.persisted) setLoading(false);
    };
    window.addEventListener('pageshow', onPageShow);
    return () => window.removeEventListener('pageshow', onPageShow);
  }, []);

  // Supabase reports a bad email link in the query string or, with the default
  // (implicit) flow, after the '#'. Check both.
  useEffect(() => {
    const query = new URLSearchParams(window.location.search);
    const hash = new URLSearchParams(window.location.hash.replace(/^#/, ''));
    const errorCode = query.get('error_code') ?? hash.get('error_code');
    const errorDescription = query.get('error_description') ?? hash.get('error_description');
    if (!errorCode && !errorDescription) return;
    if (errorCode !== 'otp_expired' && errorCode !== 'access_denied' &&
        !/expired|invalid|confirmation|email/i.test(errorDescription ?? '')) return;
    setConfirmationError('expired'); // text is chosen at render time, in the current language
    const keepHash = hash.has('error_code') || hash.has('error') ? '' : window.location.hash;
    window.history.replaceState(window.history.state, '', `${window.location.pathname}${keepHash}`);
    onRequestOpen?.();
  }, []);

  const switchMode = (mode: 'signin' | 'signup') => {
    setAuthMode(mode);
    setError(null);
    setPassphrase('');
    setShowPassword(false);
  };

  const handleResendConfirmation = async () => {
    const targetEmail = (pendingEmail ?? email).trim();
    if (!targetEmail) {
      setError(t('Enter your email address to request a confirmation link.',
                 'የማረጋገጫ ሊንክ ለመጠየቅ ኢሜይልዎን ያስገቡ።'));
      setPendingEmail(null);
      return;
    }
    setResendLoading(true);
    setError(null);
    setResendMessage(null);
    try {
      const { error: resendError } = await supabase.auth.resend({
        type: 'signup', email: targetEmail,
        options: { emailRedirectTo: window.location.origin },
      });
      if (resendError) {
        const message = resendError.message.toLowerCase();
        setError(resendError.status === 429 || message.includes('rate') || message.includes('too many')
          ? t('Please wait a few minutes before requesting another confirmation email.',
              'ሌላ የማረጋገጫ ኢሜይል ከመጠየቅዎ በፊት እባክዎ ጥቂት ደቂቃዎች ይጠብቁ።')
          : t('We could not send a confirmation email. Check the address and try again.',
              'የማረጋገጫ ኢሜይል መላክ አልተቻለም። አድራሻውን አረጋግጠው እንደገና ይሞክሩ።'));
        return;
      }
      setResendMessage(t(`Confirmation email sent to ${targetEmail}. Check your inbox and spam folder.`,
                         `የማረጋገጫ ኢሜይል ወደ ${targetEmail} ተልኳል። የገቢ መልእክት ሳጥንዎን እና አይፈለጌ (spam) ማህደሩን ይመልከቱ።`));
    } catch {
      setError(t('We could not send a confirmation email. Please try again shortly.',
                 'የማረጋገጫ ኢሜይል መላክ አልተቻለም። እባክዎ ትንሽ ቆይተው እንደገና ይሞክሩ።'));
    } finally {
      setResendLoading(false);
    }
  };

  if (!isOpen) return null;

  const handleForgotPassword = async () => {
    setError(null);
    if (!email.trim()) {
      setError(
        isAmharic
          ? 'የይለፍ ቃል መቀየሪያ ሊንክ ለመላክ እባክዎ መጀመሪያ ኢሜይልዎን ያስገቡ።'
          : 'Enter your email address above first so we can send a reset link.'
      );
      return;
    }

    setResetLoading(true);
    try {
      const { error: resetError } = await supabase.auth.resetPasswordForEmail(email.trim(), {
        redirectTo: window.location.origin,
      });
      if (resetError) throw resetError;
      onShowToast(
        isAmharic
          ? 'የይለፍ ቃል መቀየሪያ ሊንክ ወደ ኢሜይልዎ ተልኳል።'
          : 'Password reset link sent to your email.'
      );
    } catch (err) {
      setError(friendlyAuthError(err, isAmharic, {
        en: 'We couldn’t send a reset email. Please try again shortly.',
        am: 'የይለፍ ቃል መቀየሪያ ኢሜይል መላክ አልተቻለም። እባክዎ ትንሽ ቆይተው እንደገና ይሞክሩ።',
      }));
    } finally {
      setResetLoading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (authMode === 'signup' && !covenantAccepted) {
      setError(
        isAmharic
          ? 'እባክዎ የማህበረሰቡን መመሪያዎች ይቀበሉ።'
          : 'Please agree to the community reading guidelines.'
      );
      return;
    }

    setLoading(true);

    try {
      if (authMode === 'signup') {
        const trimmedName = name.trim();
        const { data, error: signUpError } = await supabase.auth.signUp({
          email: email.trim(),
          password: passphrase,
          options: {
            emailRedirectTo: window.location.origin,
            data: {
              name: trimmedName,
            },
          },
        });

        if (signUpError) {
          setError(friendlyAuthError(signUpError, isAmharic, {
            en: 'We couldn’t create your account. Please try again.',
            am: 'መለያዎን መፍጠር አልተቻለም። እባክዎ እንደገና ይሞክሩ።',
          }));
          return;
        }

        // Supabase answers a sign-up for an existing account with a user that has
        // no identities (and sends no email), so the account is not revealed.
        if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
          switchMode('signin');
          setError(
            isAmharic
              ? 'በዚህ ኢሜይል መለያ ቀድሞ ሊኖር ይችላል። ይግቡ፣ ወይም የይለፍ ቃልዎን ከረሱ “የይለፍ ቃል ረሱ?” የሚለውን ይጫኑ።'
              : 'An account may already exist for this email. Sign in, or use “Forgot password?” if you don’t remember it.'
          );
          return;
        }

        if (data.session) {
          setPendingEmail(null);
          onAuthenticated();
          onShowToast(isAmharic ? `እንኳን ደህና መጡ፣ ${trimmedName}!` : `Welcome, ${trimmedName}!`);
          onClose();
        } else {
          setPendingEmail(email.trim());
          setResendMessage(null);
        }
      } else {
        const { data, error: signInError } = await supabase.auth.signInWithPassword({
          email: email.trim(),
          password: passphrase,
        });

        if (signInError) {
          if (signInError.message.toLowerCase().includes('email not confirmed')) {
            setError(t('Please verify your email before signing in. You can request a new confirmation link below.',
                       'ከመግባትዎ በፊት እባክዎ ኢሜይልዎን ያረጋግጡ። ከታች አዲስ የማረጋገጫ ሊንክ መጠየቅ ይችላሉ።'));
            setPendingEmail(email.trim());
          } else {
            setError(t('We could not sign you in. Check your email and password and try again.',
                       'መግባት አልተቻለም። ኢሜይልዎን እና የይለፍ ቃልዎን አረጋግጠው እንደገና ይሞክሩ።'));
          }
          return;
        }

        const displayName =
          (data.user?.user_metadata as any)?.name || data.user?.email || 'Reader';

        onAuthenticated();
        onShowToast(isAmharic ? `እንኳን ደህና መጡ፣ ${displayName}!` : `Welcome back, ${displayName}!`);
        onClose();
      }
    } catch (err) {
      setError(friendlyAuthError(err, isAmharic, {
        en: 'Something went wrong. Please try again.',
        am: 'ችግር ተፈጥሯል። እባክዎ እንደገና ይሞክሩ።',
      }));
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setError(null);
    setLoading(true);

    try {
      const { error: oauthError } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo: window.location.origin,
        },
      });

      if (oauthError) {
        setError(friendlyAuthError(oauthError, isAmharic, {
          en: 'We couldn’t start Google sign-in. Please try again.',
          am: 'በGoogle መግባት መጀመር አልተቻለም። እባክዎ እንደገና ይሞክሩ።',
        }));
        setLoading(false);
      }
    } catch (err) {
      setError(friendlyAuthError(err, isAmharic, {
        en: 'We couldn’t start Google sign-in. Please try again.',
        am: 'በGoogle መግባት መጀመር አልተቻለም። እባክዎ እንደገና ይሞክሩ።',
      }));
      setLoading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="auth-modal-title"
        className="w-full max-w-md bg-theme-surface rounded-2xl p-6 shadow-2xl border border-theme max-h-[92vh] overflow-y-auto"
      >
        {/* Header with Logo */}
        <div className="flex items-center justify-between pb-3 border-b border-theme">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-theme-main text-theme-surface flex items-center justify-center shadow-xs flex-shrink-0">
              <BookOpen className="w-4 h-4 text-theme-accent" />
            </div>
            <div>
              <h2 id="auth-modal-title" className="font-serif text-lg font-semibold text-theme-main">
                {isAmharic ? 'አትሮንስ' : 'Atrons'}
              </h2>
              <span className="text-[11px] text-theme-muted block -mt-0.5">
                {isAmharic ? 'የአባላት መግቢያ' : 'Member Portal'}
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={isAmharic ? 'ዝጋ' : 'Close'}
            title={isAmharic ? 'ዝጋ' : 'Close'}
            className="w-8 h-8 rounded-full flex items-center justify-center text-theme-subtle hover:text-theme-main hover:bg-theme-subtle cursor-pointer transition-colors"
          >
            <span className="material-symbols-outlined text-[20px]">close</span>
          </button>
        </div>

        {/* Mode Switcher */}
        <div className="flex bg-theme-subtle rounded-xl p-1 my-4 border border-theme">
          <button
            type="button"
            onClick={() => switchMode('signin')}
            className={`flex-1 py-1.5 rounded-lg text-xs font-label-md uppercase tracking-wider font-semibold transition-all cursor-pointer ${
              authMode === 'signin'
                ? 'bg-theme-surface text-theme-main shadow-xs'
                : 'text-theme-muted hover:text-theme-main'
            }`}
          >
            {isAmharic ? 'ግባ' : 'Sign In'}
          </button>
          <button
            type="button"
            onClick={() => switchMode('signup')}
            className={`flex-1 py-1.5 rounded-lg text-xs font-label-md uppercase tracking-wider font-semibold transition-all cursor-pointer ${
              authMode === 'signup'
                ? 'bg-theme-surface text-theme-main shadow-xs'
                : 'text-theme-muted hover:text-theme-main'
            }`}
          >
            {isAmharic ? 'መለያ ፍጠር' : 'Create Account'}
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3.5">
          {authMode === 'signup' && (
            <div>
              <label className="block text-[11px] font-label-md uppercase tracking-wider text-theme-muted font-semibold mb-1">
                {isAmharic ? 'ሙሉ ስም' : 'Full Name'}
              </label>
              <input
                type="text"
                autoComplete="name"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Beatrice Moreau"
                className="w-full bg-theme-subtle border border-theme rounded-lg p-2.5 text-xs text-theme-main focus:outline-none focus:border-theme-accent"
              />
            </div>
          )}

          <div>
            <label className="block text-[11px] font-label-md uppercase tracking-wider text-theme-muted font-semibold mb-1">
              {isAmharic ? 'ኢሜይል አድራሻ' : 'Email Address'}
            </label>
            <input
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="name@example.com"
              className="w-full bg-theme-subtle border border-theme rounded-lg p-2.5 text-xs text-theme-main focus:outline-none focus:border-theme-accent"
            />
          </div>

          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="block text-[11px] font-label-md uppercase tracking-wider text-theme-muted font-semibold">
                {isAmharic ? 'የይለፍ ቃል' : 'Password'}
              </label>
              {authMode === 'signin' && (
                <button
                  type="button"
                  disabled={resetLoading}
                  onClick={handleForgotPassword}
                  className="text-[11px] text-theme-accent hover:underline cursor-pointer disabled:opacity-50"
                >
                  {resetLoading
                    ? isAmharic
                      ? 'በመላክ ላይ...'
                      : 'Sending...'
                    : isAmharic
                      ? 'የይለፍ ቃል ረሱ?'
                      : 'Forgot password?'}
                </button>
              )}
            </div>
            <div className="relative">
              <input
                type={showPassword ? 'text' : 'password'}
                autoComplete={authMode === 'signin' ? 'current-password' : 'new-password'}
                required
                minLength={8}
                value={passphrase}
                onChange={(e) => setPassphrase(e.target.value)}
                placeholder="••••••••••••"
                className="w-full bg-theme-subtle border border-theme rounded-lg p-2.5 text-xs text-theme-main focus:outline-none focus:border-theme-accent pr-9"
              />
              <button
                type="button"
                aria-label={showPassword ? t('Hide password', 'የይለፍ ቃሉን ደብቅ') : t('Show password', 'የይለፍ ቃሉን አሳይ')}
                onClick={() => setShowPassword(!showPassword)}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-theme-subtle hover:text-theme-main cursor-pointer"
              >
                <span className="material-symbols-outlined text-[17px]">
                  {showPassword ? 'visibility_off' : 'visibility'}
                </span>
              </button>
            </div>
            {authMode === 'signup' && (
              <p className="text-[10px] text-theme-subtle mt-1">
                {isAmharic ? 'ቢያንስ 8 ፊደላት' : 'At least 8 characters'}
              </p>
            )}
          </div>

          {authMode === 'signup' && (
            <label className="flex items-start gap-2 pt-1 text-xs text-theme-muted cursor-pointer">
              <input
                type="checkbox"
                checked={covenantAccepted}
                onChange={(e) => setCovenantAccepted(e.target.checked)}
                className="mt-0.5 rounded text-theme-accent focus:ring-theme-accent"
              />
              <span className="leading-snug">
                {isAmharic
                  ? 'የማህበረሰቡን የንባብ እና የውይይት መመሪያዎች ተቀብያለሁ።'
                  : 'I agree to the community reading and discussion guidelines.'}
              </span>
            </label>
          )}

          {confirmationError && (
            <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/50 space-y-2">
              <p className="text-xs text-amber-800 dark:text-amber-300">
                {t('This confirmation link is invalid or has expired. You can request a new link or sign in.',
                   'ይህ የማረጋገጫ ሊንክ ትክክል አይደለም ወይም ጊዜው አልፏል። አዲስ ሊንክ መጠየቅ ወይም መግባት ይችላሉ።')}
              </p>
              {pendingEmail ? (
                <button type="button" disabled={resendLoading} onClick={handleResendConfirmation} className="text-xs text-theme-accent hover:underline disabled:opacity-60">
                  {resendLoading ? t('Sending…', 'በመላክ ላይ…') : t('Resend confirmation email', 'የማረጋገጫ ኢሜይሉን እንደገና ላክ')}
                </button>
              ) : (
                <p className="text-xs text-theme-muted">{t('Enter the account email below, then use the resend option after this message.', 'የመለያውን ኢሜይል ከታች ያስገቡ፣ ከዚያ እንደገና መላኪያውን ይጠቀሙ።')}</p>
              )}
              <button type="button" onClick={() => { setConfirmationError(null); setAuthMode('signin'); }} className="block text-xs text-theme-accent hover:underline">{t('Continue to sign in', 'ወደ መግቢያ ይቀጥሉ')}</button>
            </div>
          )}

          {pendingEmail && !confirmationError && (
            <div className="p-4 rounded-xl bg-theme-subtle border border-theme space-y-3">
              <h3 className="text-sm font-semibold text-theme-main">{t('Check your email', 'ኢሜይልዎን ይመልከቱ')}</h3>
              <p className="text-xs text-theme-muted">
                {isAmharic ? (
                  <>ለ<strong className="text-theme-main">{pendingEmail}</strong> መለያ ፈጥረናል። ወደ አትሮንስ ለመግባት በኢሜይሉ ውስጥ ያለውን የማረጋገጫ ሊንክ ይጫኑ።</>
                ) : (
                  <>We created your account for <strong className="text-theme-main">{pendingEmail}</strong>. Click the confirmation link in the email to sign in to Atrons.</>
                )}
              </p>
              {resendMessage && <p className="text-xs text-green-700 dark:text-green-400">{resendMessage}</p>}
              {error && <p className="text-xs text-red-700 dark:text-red-400">{error}</p>}
              <button type="button" disabled={resendLoading} onClick={handleResendConfirmation} className="w-full py-2 rounded-lg bg-theme-main text-theme-surface text-xs font-semibold disabled:opacity-60">
                {resendLoading ? t('Sending…', 'በመላክ ላይ…') : t('Resend confirmation email', 'የማረጋገጫ ኢሜይሉን እንደገና ላክ')}
              </button>
              <button type="button" onClick={() => { setPendingEmail(null); setError(null); setAuthMode('signin'); setPassphrase(''); }} className="w-full py-2 text-xs text-theme-accent hover:underline">{t('Return to sign in', 'ወደ መግቢያ ይመለሱ')}</button>
            </div>
          )}

          {!pendingEmail && error && (
            <div className="p-2.5 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/50">
              <p className="text-xs text-red-700 dark:text-red-400 font-sans">{error}</p>
            </div>
          )}

          {!pendingEmail && <button
            type="submit"
            disabled={loading}
            className="w-full py-2.5 rounded-lg bg-theme-main hover:opacity-90 disabled:opacity-60 disabled:cursor-not-allowed text-theme-surface font-label-md text-xs uppercase tracking-wider font-semibold transition-opacity mt-2 shadow-sm cursor-pointer inline-flex items-center justify-center gap-2"
          >
            {loading ? (
              <>
                <span className="material-symbols-outlined text-[16px] animate-spin">
                  progress_activity
                </span>
                <span>{isAmharic ? 'በመጫን ላይ...' : 'Loading...'}</span>
              </>
            ) : authMode === 'signin' ? (
              isAmharic ? 'ወደ አትሮንስ ግባ' : 'Sign In to Atrons'
            ) : isAmharic ? (
              'መለያ ፍጠር'
            ) : (
              'Create Scholarly Account'
            )}
          </button>}

          {!pendingEmail && <div className="relative flex py-1 items-center">
            <div className="flex-grow border-t border-theme"></div>
            <span className="flex-shrink mx-3 text-[10px] uppercase font-label-md text-theme-subtle">
              {isAmharic ? 'ወይም በዚህ ይቀጥሉ' : 'Or continue with'}
            </span>
            <div className="flex-grow border-t border-theme"></div>
          </div>}

          {!pendingEmail && <div className="grid grid-cols-1 gap-2">
            <button
              type="button"
              disabled={loading}
              onClick={handleGoogleSignIn}
              className="py-2 px-3 rounded-lg border border-theme bg-theme-subtle hover:bg-theme-muted disabled:opacity-60 disabled:cursor-not-allowed text-xs font-semibold text-theme-main flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
            >
              <span className="material-symbols-outlined text-[16px] text-red-600">mail</span>
              <span>{isAmharic ? 'በGoogle ይቀጥሉ' : 'Continue with Google'}</span>
            </button>
          </div>}
        </form>
      </div>
    </div>
  );
};