import React, { useEffect, useState } from 'react';
import { KeyRound } from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';
import { supabase } from '../lib/supabase';

interface SetNewPasswordModalProps {
  isOpen: boolean;
  onClose: () => void;
  onShowToast: (msg: string) => void;
}

const MIN_PASSWORD_LENGTH = 8;

/** Shown after the user clicks a password-recovery email link (Supabase PASSWORD_RECOVERY event). */
export const SetNewPasswordModal: React.FC<SetNewPasswordModalProps> = ({ isOpen, onClose, onShowToast }) => {
  const { isAmharic } = useLanguage();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  useEffect(() => {
    if (!isOpen) {
      setPassword('');
      setConfirm('');
      setError(null);
      setSaving(false);
      setShowPassword(false);
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (password.length < MIN_PASSWORD_LENGTH) {
      setError(isAmharic ? 'የይለፍ ቃል ቢያንስ 8 ፊደላት መሆን አለበት' : `Password must be at least ${MIN_PASSWORD_LENGTH} characters.`);
      return;
    }
    if (password !== confirm) {
      setError(isAmharic ? 'የይለፍ ቃሎቹ አይመሳሰሉም' : 'Passwords do not match.');
      return;
    }

    setSaving(true);
    try {
      const { error: updateError } = await supabase.auth.updateUser({ password });
      if (updateError) {
        const message = updateError.message.toLowerCase();
        const expired = message.includes('expired') || message.includes('session');
        setError(expired
          ? (isAmharic
            ? 'የይለፍ ቃል መቀየሪያ ሊንኩ ጊዜው አልፏል። አዲስ የይለፍ ቃል መቀየሪያ ኢሜይል ይጠይቁ።'
            : 'This password reset link has expired. Request a new password reset email and try again.')
          : (isAmharic
            ? 'የይለፍ ቃሉን መቀየር አልተቻለም። የይለፍ ቃል መስፈርቶቹን አረጋግጠው እንደገና ይሞክሩ።'
            : 'We could not update your password. Check the password requirements and try again.'));
        return;
      }
      onShowToast(isAmharic ? 'የይለፍ ቃል ተቀይሯል' : 'Password updated. You are signed in.');
      onClose();
    } catch {
      setError(isAmharic
        ? 'የይለፍ ቃል መቀየር አልተቻለም። ሊንኩ ጊዜው አልፎ ሊሆን ይችላል፤ አዲስ ይጠይቁ።'
        : 'We could not update your password. The reset link may have expired; request a new one and try again.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-black/50"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="set-new-password-title"
        className="w-full max-w-md bg-theme-surface rounded-2xl p-6 shadow-2xl border border-theme"
      >
        <div className="flex items-center gap-2.5 pb-3 border-b border-theme">
          <div className="w-8 h-8 rounded-lg bg-theme-main text-theme-surface flex items-center justify-center flex-shrink-0">
            <KeyRound className="w-4 h-4 text-theme-accent" />
          </div>
          <h2 id="set-new-password-title" className="font-serif text-lg font-semibold text-theme-main">
            {isAmharic ? 'አዲስ የይለፍ ቃል ያስገቡ' : 'Set a new password'}
          </h2>
        </div>

        <form onSubmit={handleSubmit} className="pt-4 space-y-3">
          <p className="text-xs text-theme-muted">
            {isAmharic
              ? 'ከመለያዎ ጋር የሚጠቀሙበትን አዲስ የይለፍ ቃል ይምረጡ።'
              : 'Choose a new password for your account.'}
          </p>
          <input
            type={showPassword ? 'text' : 'password'}
            required
            minLength={MIN_PASSWORD_LENGTH}
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder={isAmharic ? 'አዲስ የይለፍ ቃል (ቢያንስ 8 ፊደላት)' : 'New password (min 8 characters)'}
            className="w-full bg-theme-subtle border border-theme rounded-lg px-3 py-2 text-sm text-theme-main focus:outline-none focus:border-theme-accent"
          />
          <input
            type={showPassword ? 'text' : 'password'}
            required
            minLength={MIN_PASSWORD_LENGTH}
            autoComplete="new-password"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            placeholder={isAmharic ? 'አዲሱን የይለፍ ቃል ያረጋግጡ' : 'Confirm new password'}
            className="w-full bg-theme-subtle border border-theme rounded-lg px-3 py-2 text-sm text-theme-main focus:outline-none focus:border-theme-accent"
          />
          <button
            type="button"
            onClick={() => setShowPassword((shown) => !shown)}
            className="text-xs text-theme-accent hover:underline cursor-pointer"
          >
            {showPassword
              ? (isAmharic ? 'የይለፍ ቃሉን ደብቅ' : 'Hide passwords')
              : (isAmharic ? 'የይለፍ ቃሉን አሳይ' : 'Show passwords')}
          </button>
          {error && <p role="alert" className="text-xs text-red-600 dark:text-red-400">{error}</p>}
          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-2 text-xs text-theme-muted hover:text-theme-main cursor-pointer"
            >
              {isAmharic ? 'አሁን አይደለም' : 'Not now'}
            </button>
            <button
              type="submit"
              disabled={saving || !password || !confirm}
              className="px-3.5 py-2 rounded-lg bg-theme-main text-theme-surface text-xs font-semibold cursor-pointer disabled:opacity-50"
            >
              {saving ? (isAmharic ? 'በማስቀመጥ ላይ...' : 'Saving...') : (isAmharic ? 'የይለፍ ቃል አስቀምጥ' : 'Save password')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};