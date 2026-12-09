import React from 'react';
import { Lock } from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';

interface SignInPromptProps {
  title?: string;
  message?: string;
  onSignIn: () => void;
  onSignUp?: () => void;
}

export const SignInPrompt: React.FC<SignInPromptProps> = ({ title, message, onSignIn, onSignUp }) => {
  const { isAmharic } = useLanguage();

  return (
    <div className="mx-auto flex min-h-[60vh] w-full max-w-lg flex-1 items-center px-4">
      <div className="w-full rounded-2xl border border-theme bg-theme-surface p-8 text-center">
        <Lock className="mx-auto mb-4 text-theme-accent" size={32} />
        <h1 className="font-serif text-2xl text-theme-main">
          {title ?? (isAmharic ? 'መግባት ያስፈልጋል' : 'Sign in to continue')}
        </h1>
        <p className="mt-2 text-sm text-theme-muted">
          {message ??
            (isAmharic
              ? 'ይህን ገጽ ለማየት እባክዎ ይግቡ ወይም መለያ ይፍጠሩ።'
              : 'Please sign in or create an account to view this page.')}
        </p>
        <div className="mt-6 flex flex-col sm:flex-row items-center justify-center gap-2">
          <button
            type="button"
            onClick={onSignIn}
            className="inline-flex items-center justify-center rounded-xl bg-theme-main px-4 py-2.5 text-sm font-semibold text-theme-surface cursor-pointer"
          >
            {isAmharic ? 'ግባ' : 'Sign in'}
          </button>
          {onSignUp && (
            <button
              type="button"
              onClick={onSignUp}
              className="inline-flex items-center justify-center rounded-xl border border-theme px-4 py-2.5 text-sm font-semibold text-theme-main cursor-pointer"
            >
              {isAmharic ? 'መለያ ክፈት' : 'Create account'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};