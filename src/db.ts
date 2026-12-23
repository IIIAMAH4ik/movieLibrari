import { createClient } from '@supabase/supabase-js'
import type { Entry, EntryFields, Media, Profile } from './types'

const url = import.meta.env.VITE_SUPABASE_URL?.trim()
const key = import.meta.env.VITE_SUPABASE_ANON_KEY?.trim()

export const superConfigured = Boolean(url?.startsWith('https://') && key)
export const supabase = superConfigured ? createClient(url!, key!) : null
export const entrySelect = '*, media:media_catalog(*)'

export async function fetchEntries(id: string): Promise<Entry[]> {
  if (!supabase) return []
  const { data, error } = await supabase.from('entries')
    .select(entrySelect).eq('user_id', id).order('updated_at', { ascending: false })
  if (error) throw error
  return (data ?? []) as unknown as Entry[]
}

export async function fetchProfiles(): Promise<Profile[]> {
  if (!supabase) return []
  const { data, error } = await supabase.from('profiles').select('*').order('display_name').limit(200)
  if (error) throw error
  return data as Profile[]
}

export async function fetchProfile(id: string): Promise<Profile | null> {
  if (!supabase) return null
  const { data, error } = await supabase.from('profiles').select('*').eq('id', id).maybeSingle()
  if (error) throw error
  return data as Profile | null
}

export async function saveEntry(userId: string, media: Media, fields: EntryFields): Promise<Entry> {
  if (!supabase) throw new Error('Подключите Supabase')
  const { id: _ignored, ...input } = media
  const { error: catalogError } = await supabase.from('media_catalog')
    .upsert(input, { onConflict: 'catalog_key', ignoreDuplicates: true })
  if (catalogError) throw catalogError
  const { data: catalog, error: findError } = await supabase.from('media_catalog')
    .select('*').eq('catalog_key', media.catalog_key).single()
  if (findError) throw findError
  const { data, error } = await supabase.from('entries')
    .upsert({ ...fields, user_id: userId, media_id: catalog.id, updated_at: new Date().toISOString() },
      { onConflict: 'user_id,media_id' })
    .select(entrySelect).single()
  if (error) throw error
  return data as unknown as Entry
}

export async function removeEntry(id: string) {
  if (!supabase) throw new Error('База не подключена')
  const { error } = await supabase.from('entries').delete().eq('id', id)
  if (error) throw error
}

export async function updateProfile(profile: Profile): Promise<Profile> {
  if (!supabase) throw new Error('База не подключена')
  const { id, ...fields } = profile
  const { data, error } = await supabase.from('profiles')
    .update(fields).eq('id', id).select('*').single()
  if (error) throw error
  return data as Profile
}

// Общий каталог: без API-ключей в браузере.
export async function searchCatalog(query: string): Promise<Media[]> {
  if (!supabase) return []
  const { data, error } = await supabase.rpc('search_media_catalog', {
    p_query: query.trim(), p_limit: 40,
  })
  if (error) throw error
  return (data ?? []) as Media[]
}

export async function countCatalog(): Promise<number> {
  if (!supabase) return 0
  const { count, error } = await supabase.from('media_catalog').select('id', { count: 'exact', head: true })
  if (error) throw error
  return count ?? 0
}

type CatalogStatus = { configured: boolean; canSeed: boolean }
async function invokeCatalog<T>(body: Record<string, unknown>): Promise<T> {
  if (!supabase) throw new Error('База не подключена')
  const { data, error } = await supabase.functions.invoke('catalog-search', { body })
  if (error) {
    // FunctionsHttpError exposes the original response in context.
    if (error.context instanceof Response) {
      const detail = await error.context.json().catch(() => null)
      if (typeof detail?.error === 'string') throw new Error(detail.error)
    }
    throw new Error('Внешний каталог TMDB недоступен')
  }
  return data as T
}

export async function catalogStatus(): Promise<CatalogStatus> {
  return invokeCatalog<CatalogStatus>({ action: 'status' })
}

export async function searchTmdb(query: string): Promise<Media[]> {
  if (query.trim().length < 2) return []
  const { items } = await invokeCatalog<{ items: Media[] }>({ action: 'search', query: query.trim() })
  return items ?? []
}

export async function resolveCatalogMedia(media: Media): Promise<Media> {
  // Новые результаты TMDB имеют временный ID; локальные карточки — UUID.
  if (!media.catalog_key.startsWith('tmdb:')) return media
  const { item } = await invokeCatalog<{ item: Media }>({ action: 'resolve', key: media.catalog_key })
  return item
}

export async function seedCatalogPage(page: number): Promise<number> {
  const { processed } = await invokeCatalog<{ processed: number }>({ action: 'seed', page })
  return processed
}
