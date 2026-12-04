import { supabase } from './supabase';

export type ContentTagTable = 'discussion_post_tags' | 'review_tags';
export type ContentTagForeignKey = 'post_id' | 'review_id';

export interface ContentTag {
  id: string;
  name: string;
  slug: string;
  category: string | null;
}

export const tagSlug = (name: string): string => name
  .trim()
  .replace(/\s+/g, ' ')
  .normalize('NFKD')
  .replace(/[\u0300-\u036f]/g, '')
  .toLocaleLowerCase()
  .replace(/[^\p{L}\p{N}]+/gu, '-')
  .replace(/^-|-$/g, '');

export const normalizeTags = (tags: string[]): string[] => [...new Map(tags
  .map((tag) => tag.trim().replace(/\s+/g, ' '))
  .filter((name) => tagSlug(name))
  .map((name) => [tagSlug(name), name] as const)).values()];

export const loadTagCatalog = async (): Promise<ContentTag[]> => {
  const { data, error } = await supabase.from('tags').select('id, name, slug, category').order('name');
  if (error) throw error;
  return (data ?? []) as ContentTag[];
};

export const loadContentTags = async (
  table: ContentTagTable,
  foreignKey: ContentTagForeignKey,
  ids: string[],
): Promise<Record<string, string[]>> => {
  if (!ids.length) return {};
  const { data, error } = await supabase.from(table).select(`${foreignKey}, tag:tags(name)`).in(foreignKey, ids);
  if (error) throw error;
  return (data ?? []).reduce<Record<string, string[]>>((result, row) => {
    const relation = row as unknown as Record<string, any>;
    const name = relation.tag?.name;
    if (name) result[relation[foreignKey] as string] = normalizeTags([...(result[relation[foreignKey] as string] ?? []), name]);
    return result;
  }, {});
};

const ensureTag = async (name: string): Promise<string> => {
  const slug = tagSlug(name);
  const { data: existing, error: findError } = await supabase.from('tags').select('id').eq('slug', slug).maybeSingle();
  if (findError) throw findError;
  if (existing) return existing.id;

  const { data, error } = await supabase.from('tags').insert({ name, slug, category: 'content' }).select('id').single();
  if (!error) return data.id;
  if (error.code !== '23505') throw error;

  const { data: raced, error: raceError } = await supabase.from('tags').select('id').eq('slug', slug).single();
  if (raceError) throw raceError;
  return raced.id;
};

export const ensureContentTags = async (names: string[]): Promise<string[]> =>
  Promise.all(normalizeTags(names).map(ensureTag));

export const saveContentTags = async (
  table: ContentTagTable,
  foreignKey: ContentTagForeignKey,
  id: string,
  names: string[],
): Promise<void> => {
  const tags = normalizeTags(names);
  const tagIds = await ensureContentTags(tags);
  const replacements = tagIds.map((tagId) => ({ [foreignKey]: id, tag_id: tagId }));

  // Insert all replacements before removing stale links. On failure, existing
  // relationships remain intact and a retry can safely complete the update.
  if (replacements.length) {
    const { error } = await supabase.from(table).upsert(replacements, {
      onConflict: `${foreignKey},tag_id`,
      ignoreDuplicates: true,
    });
    if (error) throw error;
  }

  const { data: current, error: loadError } = await supabase.from(table).select('tag_id').eq(foreignKey, id);
  if (loadError) throw loadError;
  const desired = new Set(tagIds);
  for (const relation of current ?? []) {
    if (desired.has(relation.tag_id)) continue;
    const { error } = await supabase.from(table).delete().eq(foreignKey, id).eq('tag_id', relation.tag_id);
    if (error) throw error;
  }
};

export const normalizeCustomTags = (tags: string[]): string[] => {
  const seen = new Set<string>();
  const normalized: string[] = [];

  for (const rawTag of tags) {
    let cleaned = rawTag.trim();
    cleaned = cleaned.replace(/[^\p{L}\p{N} -]/gu, '');
    cleaned = cleaned.replace(/-+/g, '-');
    cleaned = cleaned.replace(/[\s]+/g, ' ');
    cleaned = cleaned.replace(/^-+|-+$/g, '').trim();

    if (cleaned.length < 2) continue;

    const titleCased = cleaned
      .toLocaleLowerCase()
      .replace(/(^|[ -])(\p{L})(\p{L}*)/gu, (_match, separator: string, first: string, rest: string) =>
        `${separator}${first.toLocaleUpperCase()}${rest}`);
    const key = titleCased.toLocaleLowerCase();
    if (seen.has(key)) continue;

    seen.add(key);
    normalized.push(titleCased);
    if (normalized.length === 3) break;
  }

  return normalized;
};
