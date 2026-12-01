import { supabase } from './supabase';

const tagSlug = (name: string) => name.toLocaleLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '');

export const normalizeTags = (tags: string[]): string[] => [...new Map(tags
  .map((tag) => tag.trim().replace(/\s+/g, ' '))
  .filter((name) => tagSlug(name))
  .map((name) => [tagSlug(name), name] as const)).values()];

export const loadContentTags = async (table: 'discussion_post_tags' | 'review_tags', foreignKey: 'post_id' | 'review_id', ids: string[]) => {
  if (!ids.length) return {} as Record<string, string[]>;
  const { data, error } = await supabase.from(table).select(`${foreignKey}, tag:tags(name)`).in(foreignKey, ids);
  if (error) throw error;
  return (data ?? []).reduce<Record<string, string[]>>((result, row: any) => {
    const name = row.tag?.name;
    if (name) result[row[foreignKey]] = [...(result[row[foreignKey]] ?? []), name];
    return result;
  }, {});
};

export const saveContentTags = async (table: 'discussion_post_tags' | 'review_tags', foreignKey: 'post_id' | 'review_id', id: string, names: string[]) => {
  const tags = normalizeTags(names);
  const rows = await Promise.all(tags.map(async (name) => {
    const slug = tagSlug(name);
    const { data: existing, error: findError } = await supabase.from('tags').select('id').eq('slug', slug).maybeSingle();
    if (findError) throw findError;
    if (existing) return { [foreignKey]: id, tag_id: existing.id };
    const { data, error } = await supabase.from('tags').insert({ name, slug, category: 'content' }).select('id').single();
    if (error?.code === '23505') {
      const { data: raced, error: raceError } = await supabase.from('tags').select('id').eq('slug', slug).single();
      if (raceError) throw raceError;
      return { [foreignKey]: id, tag_id: raced.id };
    }
    if (error) throw error;
    return { [foreignKey]: id, tag_id: data.id };
  }));
  const { error: clearError } = await supabase.from(table).delete().eq(foreignKey, id);
  if (clearError) throw clearError;
  if (rows.length) {
    const { error } = await supabase.from(table).insert(rows);
    if (error) throw error;
  }
};
