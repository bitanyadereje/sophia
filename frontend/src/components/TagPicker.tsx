import React, { useState } from 'react';
import { normalizeCustomTags, normalizeTags, tagSlug } from '../lib/contentTags';

interface TagPickerProps {
  value: string[];
  onChange: (tags: string[]) => void;
  presets?: string[];
  availableTags?: string[];
  presetLabels?: Record<string, string>;
  label: string;
  isAmharic?: boolean;
  maxCustomTags?: number;
}

export const TagPicker: React.FC<TagPickerProps> = ({
  value,
  onChange,
  presets = [],
  availableTags = [],
  presetLabels = {},
  label,
  isAmharic = false,
  maxCustomTags = 10,
}) => {
  const [draft, setDraft] = useState('');
  const [message, setMessage] = useState('');
  const presetSlugs = new Set(presets.map(tagSlug));
  const options = normalizeTags([...presets, ...availableTags, ...value]);
  const selected = new Set(value.map(tagSlug));
  const selectedCustomCount = value.filter((tag) => !presetSlugs.has(tagSlug(tag))).length;

  const toggleTag = (tag: string) => {
    const slug = tagSlug(tag);
    if (selected.has(slug)) {
      onChange(value.filter((item) => tagSlug(item) !== slug));
      setMessage('');
      return;
    }

    if (!presetSlugs.has(slug)) {
      const normalized = normalizeCustomTags([tag]);
      if (!normalized.length) return;
      if (selectedCustomCount >= maxCustomTags) {
        setMessage(isAmharic ? `ከ${maxCustomTags} በላይ ብጁ መለያዎች አይፈቀዱም።` : `You can select up to ${maxCustomTags} custom tags.`);
        return;
      }
      onChange(normalizeTags([...value, normalized[0]]));
    } else {
      onChange(normalizeTags([...value, tag]));
    }
    setMessage('');
  };

  const addCustomTag = () => {
    const normalized = normalizeCustomTags([draft]);
    if (!normalized.length) {
      setMessage(isAmharic ? 'ቢያንስ 2 ፊደሎች ያስገቡ።' : 'Enter at least 2 characters.');
      return;
    }

    const tag = normalized[0];
    if (selected.has(tagSlug(tag))) {
      setMessage(isAmharic ? 'ይህ መለያ አስቀድሞ ተመርጧል' : 'That tag is already selected.');
      setDraft('');
      return;
    }
    if (selectedCustomCount >= maxCustomTags) {
      setMessage(isAmharic ? `ከ${maxCustomTags} በላይ ብጁ መለያዎች አይፈቀዱም።` : `You can select up to ${maxCustomTags} custom tags.`);
      setDraft('');
      return;
    }

    onChange(normalizeTags([...value, tag]));
    setMessage('');
    setDraft('');
  };

  const suggestionQuery = draft.trim().toLocaleLowerCase();
  const suggestions = normalizeCustomTags(availableTags)
    .filter((tag) => !suggestionQuery || tag.toLocaleLowerCase().includes(suggestionQuery))
    .filter((tag) => !selected.has(tagSlug(tag)))
    .slice(0, 6);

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
              onClick={() => toggleTag(tag)}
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
