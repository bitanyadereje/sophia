import React, { useState } from 'react';
import { normalizeTags, tagSlug } from '../lib/contentTags';

interface TagPickerProps {
  value: string[];
  onChange: (tags: string[]) => void;
  presets?: string[];
  availableTags?: string[];
  presetLabels?: Record<string, string>;
  label: string;
  isAmharic?: boolean;
}

export const TagPicker: React.FC<TagPickerProps> = ({
  value,
  onChange,
  presets = [],
  availableTags = [],
  presetLabels = {},
  label,
  isAmharic = false,
}) => {
  const [draft, setDraft] = useState('');
  const [message, setMessage] = useState('');
  const options = normalizeTags([...presets, ...availableTags, ...value]);
  const selected = new Set(value.map(tagSlug));

  const addCustomTag = () => {
    const next = normalizeTags([...value, draft]);
    if (next.length === normalizeTags(value).length) {
      setMessage(isAmharic ? 'ይህ መለያ አስቀድሞ ተመርጧል' : 'That tag is already selected.');
    } else {
      onChange(next);
      setMessage('');
    }
    setDraft('');
  };

  return (
    <fieldset className="min-w-0 space-y-2">
      <legend className="mb-2 text-sm font-semibold text-theme-main">{label}</legend>
      <div className="flex flex-wrap gap-2">
        {options.map((tag) => {
          const isSelected = selected.has(tagSlug(tag));
          return (
            <button
              key={tagSlug(tag)}
              type="button"
              aria-pressed={isSelected}
              onClick={() => onChange(isSelected
                ? value.filter((item) => tagSlug(item) !== tagSlug(tag))
                : normalizeTags([...value, tag]))}
              className={`min-h-10 max-w-full break-words rounded-full border px-3 py-1.5 text-xs ${isSelected ? 'border-theme-accent bg-theme-accent-light text-theme-accent' : 'border-theme bg-theme-subtle text-theme-muted'}`}
            >
              {presetLabels[tag] ?? tag}
            </button>
          );
        })}
      </div>
      {!options.length && <p className="text-xs text-theme-muted">{isAmharic ? 'ገና ያሉ መለያዎች የሉም።' : 'No existing tags yet. Add a custom tag.'}</p>}
      <div className="flex min-w-0 flex-wrap gap-2 sm:flex-nowrap">
        <input
          aria-label={isAmharic ? 'መለያ ጨምር' : 'Add a custom tag'}
          maxLength={40}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); if (draft.trim()) addCustomTag(); } }}
          placeholder={isAmharic ? 'አዲስ መለያ ያስገቡ' : 'Add a custom tag'}
          className="min-w-0 flex-1 rounded-lg border border-theme bg-theme-surface px-3 py-2 text-sm"
        />
        <button type="button" onClick={addCustomTag} disabled={!draft.trim()} className="min-h-10 rounded-lg border border-theme px-3 text-sm disabled:opacity-50">
          {isAmharic ? 'ጨምር' : 'Add'}
        </button>
      </div>
      <p role="status" className="min-h-4 text-xs text-theme-muted">{message}</p>
      {!!value.length && (
        <div className="flex flex-wrap gap-1.5" aria-label={isAmharic ? 'የተመረጡ መለያዎች' : 'Selected tags'}>
          {value.map((tag) => (
            <span key={tagSlug(tag)} className="max-w-full break-words rounded-full bg-theme-subtle px-2.5 py-1 text-xs text-theme-accent">{tag}</span>
          ))}
        </div>
      )}
    </fieldset>
  );
};
