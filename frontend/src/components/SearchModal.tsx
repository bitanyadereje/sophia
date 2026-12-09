import React, { useState, useEffect } from 'react';
import { Book, ScreenId } from '../types';
import { useLanguage } from '../context/LanguageContext';
import { useQuery } from '@tanstack/react-query';
import { loadNotes } from '../features/notes/notes.service';
import { loadReadingPaths } from '../features/reading-paths/path.service';

interface SearchModalProps {
  isOpen: boolean;
  onClose: () => void;
  books?: Book[];
  authUserId: string | null;
  onNavigate: (screen: ScreenId) => void;
  onSelectBook?: (bookId: string) => void;
  onSelectPath?: (pathId: string) => void;
}

export const SearchModal: React.FC<SearchModalProps> = ({
  isOpen,
  onClose,
  books = [],
  authUserId,
  onNavigate,
  onSelectBook,
  onSelectPath,
}) => {
  const { isAmharic } = useLanguage();
  const [term, setTerm] = useState('');

  const { data: notes = [] } = useQuery({
    queryKey: ['notes', authUserId],
    queryFn: () => loadNotes(authUserId!),
    enabled: isOpen && Boolean(authUserId),
  });

  const { data: paths = [] } = useQuery({
    queryKey: ['reading-paths'],
    queryFn: loadReadingPaths,
    enabled: isOpen,
  });

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const q = term.toLowerCase().trim();

  const matchedBooks = q
    ? books.filter(
        (b) =>
          b.title.toLowerCase().includes(q) ||
          b.author_name.toLowerCase().includes(q) ||
          (b.description ?? '').toLowerCase().includes(q),
      )
    : books.slice(0, 3);

  const matchedPaths = q
    ? paths.filter(
        (p) =>
          p.title.toLowerCase().includes(q) ||
          (p.description ?? '').toLowerCase().includes(q) ||
          p.topic.toLowerCase().includes(q),
      )
    : paths.slice(0, 3);

  const matchedNotes = q
    ? notes.filter(
        (n) =>
          n.content.toLowerCase().includes(q) ||
          (n.title ?? '').toLowerCase().includes(q),
      )
    : [];

  const hasAnyResults =
    matchedBooks.length > 0 || matchedPaths.length > 0 || matchedNotes.length > 0;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center p-4 pt-16 sm:pt-20 bg-black/50"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl bg-theme-surface rounded-2xl shadow-2xl border border-theme overflow-hidden flex flex-col max-h-[80vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Search Input Bar */}
        <div className="p-4 border-b border-theme flex items-center gap-3 bg-theme-subtle">
          <span className="material-symbols-outlined text-theme-subtle text-[22px]">search</span>
          <input
            type="text"
            autoFocus
            value={term}
            onChange={(e) => setTerm(e.target.value)}
            placeholder={
              isAmharic
                ? 'መጻሕፍትን፣ የንባብ መንገዶችን እና ማስታወሻዎችን ፈልግ...'
                : 'Search books, reading paths, and notes...'
            }
            className="flex-1 bg-transparent text-sm text-theme-main placeholder:text-theme-subtle focus:outline-none"
          />
          {term && (
            <button
              onClick={() => setTerm('')}
              className="text-theme-subtle hover:text-theme-main cursor-pointer"
              aria-label="Clear search"
            >
              <span className="material-symbols-outlined text-[18px]">close</span>
            </button>
          )}
          <button
            onClick={onClose}
            className="text-xs font-label-md uppercase font-semibold text-theme-muted hover:text-theme-main cursor-pointer ml-1"
          >
            {isAmharic ? 'ዝጋ' : 'Esc'}
          </button>
        </div>

        {/* Results Body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {!hasAnyResults && (
            <div className="py-8 text-center text-sm text-theme-muted">
              {isAmharic ? 'ምንም ውጤት አልተገኘም።' : 'No matching books, paths, or notes found.'}
            </div>
          )}

          {/* Books */}
          {matchedBooks.length > 0 && (
            <div>
              <span className="font-label-md text-[10px] uppercase font-bold text-theme-accent block mb-2">
                {isAmharic ? 'መጻሕፍት' : 'Books'} ({matchedBooks.length})
              </span>
              <div className="space-y-1.5">
                {matchedBooks.map((book) => (
                  <button
                    key={book.id}
                    onClick={() => {
                      onClose();
                      if (onSelectBook) onSelectBook(book.id);
                      else onNavigate('colloquium');
                    }}
                    className="w-full p-2.5 rounded-lg hover:bg-theme-subtle text-left flex items-center justify-between group cursor-pointer transition-colors"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="material-symbols-outlined text-[18px] text-theme-subtle group-hover:text-theme-accent">
                        menu_book
                      </span>
                      <div className="min-w-0">
                        <span className="font-serif text-xs sm:text-sm font-bold text-theme-main block truncate">
                          {book.title}
                        </span>
                        <span className="text-[11px] text-theme-muted truncate block">
                          {book.author_name}
                        </span>
                      </div>
                    </div>
                    <span className="material-symbols-outlined text-[16px] text-theme-subtle">
                      chevron_right
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Paths */}
          {matchedPaths.length > 0 && (
            <div>
              <span className="font-label-md text-[10px] uppercase font-bold text-theme-accent block mb-2">
                {isAmharic ? 'የንባብ መንገዶች' : 'Reading Paths'} ({matchedPaths.length})
              </span>
              <div className="space-y-1.5">
                {matchedPaths.map((p) => (
                  <button
                    key={p.id}
                    onClick={() => {
                      onClose();
                      if (onSelectPath) onSelectPath(p.id);
                      else onNavigate('paths');
                    }}
                    className="w-full p-2.5 rounded-lg hover:bg-theme-subtle text-left flex items-center justify-between group cursor-pointer transition-colors"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="material-symbols-outlined text-[18px] text-theme-subtle group-hover:text-theme-accent">
                        alt_route
                      </span>
                      <div className="min-w-0">
                        <span className="font-serif text-xs sm:text-sm font-bold text-theme-main block truncate">
                          {p.title}
                        </span>
                        <span className="text-[11px] text-theme-muted truncate block">
                          {p.topic}
                          {p.difficulty ? ` · ${p.difficulty}` : ''}
                        </span>
                      </div>
                    </div>
                    <span className="material-symbols-outlined text-[16px] text-theme-subtle">
                      chevron_right
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Notes */}
          {matchedNotes.length > 0 && (
            <div>
              <span className="font-label-md text-[10px] uppercase font-bold text-theme-accent block mb-2">
                {isAmharic ? 'ማስታወሻዎች እና ጥቅሶች' : 'Notes & Quotes'} ({matchedNotes.length})
              </span>
              <div className="space-y-1.5">
                {matchedNotes.map((n) => (
                  <button
                    key={n.id}
                    onClick={() => {
                      onClose();
                      onNavigate('notes');
                    }}
                    className="w-full p-2.5 rounded-lg hover:bg-theme-subtle text-left flex items-start gap-2.5 group cursor-pointer transition-colors"
                  >
                    <span className="material-symbols-outlined text-[18px] text-theme-subtle group-hover:text-theme-accent mt-0.5">
                      edit_note
                    </span>
                    <div className="min-w-0 flex-1">
                      <span className="font-serif text-xs font-semibold text-theme-main block truncate">
                        {n.title || (isAmharic ? 'ማስታወሻ' : 'Note')}
                      </span>
                      <p className="text-[11px] text-theme-muted italic line-clamp-2 mt-0.5">{n.content}</p>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};