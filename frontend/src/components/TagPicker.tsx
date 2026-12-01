import React, { useState } from 'react';
import { normalizeTags } from '../lib/contentTags';

const sameTag = (left: string, right: string) => normalizeTags([left])[0] === normalizeTags([right])[0];

export const TagPicker: React.FC<{ value: string[]; onChange: (tags: string[]) => void; presets: string[] }> = ({ value, onChange, presets }) => {
  const [draft, setDraft] = useState('');
  const add = (raw: string) => {
    const next = normalizeTags([...value, raw]);
    if (next.length !== value.length) onChange(next);
    setDraft('');
  };
  return <div className="space-y-2">
    <div className="flex flex-wrap gap-2">{[...presets, ...value.filter((tag) => !presets.some((preset) => sameTag(preset, tag)))].map((tag) => {
      const selected = value.some((item) => sameTag(item, tag));
      return <button key={tag} type="button" aria-pressed={selected} onClick={() => onChange(selected ? value.filter((item) => !sameTag(item, tag)) : normalizeTags([...value, tag]))} className={`min-h-10 max-w-full break-words rounded-full border px-3 py-1.5 text-xs ${selected ? 'border-theme-accent bg-theme-accent-light text-theme-accent' : 'border-theme bg-theme-subtle text-theme-muted'}`}>{tag}</button>;
    })}</div>
    <form onSubmit={(event) => { event.preventDefault(); add(draft); }} className="flex gap-2">
      <input aria-label="Custom tag" maxLength={40} value={draft} onChange={(event) => setDraft(event.target.value)} placeholder="Add a custom tag" className="min-w-0 flex-1 rounded-lg border border-theme bg-theme-surface px-3 py-2 text-sm" />
      <button type="submit" disabled={!draft.trim()} className="min-h-10 rounded-lg border border-theme px-3 text-sm disabled:opacity-50">Add</button>
    </form>
    {!!value.length && <div className="flex flex-wrap gap-1.5">{value.map((tag) => <span key={tag} className="max-w-full break-words rounded-full bg-theme-subtle px-2.5 py-1 text-xs text-theme-accent">{tag}</span>)}</div>}
  </div>;
};
