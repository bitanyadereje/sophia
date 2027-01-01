import React from 'react';
import { useLanguage } from '../context/LanguageContext';

const CrashScreen: React.FC<{ onRetry: () => void }> = ({ onRetry }) => {
  const { isAmharic } = useLanguage();
  return (
    <main
      role="alert"
      className="min-h-screen flex items-center justify-center p-6 bg-theme-app text-theme-main"
    >
      <div className="max-w-md text-center space-y-4">
        <h1 className="font-serif text-2xl font-bold">
          {isAmharic ? 'የሆነ ችግር ተፈጥሯል' : 'Something went wrong'}
        </h1>
        <p className="text-sm text-theme-muted leading-relaxed">
          {isAmharic
            ? 'ይህን ገጽ ማሳየት አልተቻለም። እባክዎ እንደገና ይሞክሩ። ችግሩ ከቀጠለ ገጹን ያድሱ።'
            : 'This page could not be displayed. Please try again, and reload the page if the problem continues.'}
        </p>
        <div className="flex items-center justify-center gap-3">
          <button
            type="button"
            onClick={onRetry}
            className="rounded-xl border border-theme px-4 py-2 text-sm font-semibold hover:bg-theme-subtle cursor-pointer"
          >
            {isAmharic ? 'እንደገና ሞክር' : 'Try again'}
          </button>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="rounded-xl bg-[#c8a256] px-4 py-2 text-sm font-semibold text-[#0d0e11] hover:opacity-90 cursor-pointer"
          >
            {isAmharic ? 'ገጹን አድስ' : 'Reload page'}
          </button>
        </div>
      </div>
    </main>
  );
};

interface State {
  hasError: boolean;
}

/**
 * Catches errors thrown while rendering so one broken screen shows a
 * recovery message instead of blanking the whole app.
 */
export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  state: State = { hasError: false };

  static getDerivedStateFromError(): State {
    return { hasError: true };
  }

  componentDidCatch(error: unknown, info: React.ErrorInfo) {
    console.error('Unhandled render error:', error, info.componentStack);
  }

  render() {
    if (this.state.hasError) {
      return <CrashScreen onRetry={() => this.setState({ hasError: false })} />;
    }
    return this.props.children;
  }
}
