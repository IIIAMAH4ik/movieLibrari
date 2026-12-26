import { createClient } from '@supabase/supabase-js'
import type { AvatarChange, Entry, EntryFields, EntryChanges, Media, MediaExtrasData, Profile, TopMove, TopPlacement, TonightRequest, TonightCandidate } from './types'

const url = import.meta.env.VITE_SUPABASE_URL?.trim()
const key = import.meta.env.VITE_SUPABASE_ANON_KEY?.trim()

export const superConfigured = Boolean(url?.startsWith('https://') && key)
export const supabase = superConfigured ? createClient(url!, key!) : null
export const entrySelect = '*, media:media_catalog(*)'

export async function fetchEntries(id: string, publicOnly = false): Promise<Entry[]> {
  if (!supabase) return []
  const entries: Entry[] = []
  const pageSize = 500
  // Large libraries (including the tier-list pool) must not stop at the API row limit.
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = publicOnly
      ? await supabase.rpc('social_public_entries', { p_owner: id, p_offset: offset, p_limit: pageSize })
      : await supabase.from('entries')
      .select(entrySelect).eq('user_id', id)
      .order('updated_at', { ascending: false }).order('id')
      .range(offset, offset + pageSize - 1)
    if (error) throw error
    const page = (data ?? []) as unknown as Entry[]
    entries.push(...page)
    if (page.length < pageSize) return entries
  }
}

export async function moveTopEntry(move: TopMove): Promise<TopPlacement[]> {
  if (!supabase) throw new Error('База не подключена')
  const { data, error } = await supabase.rpc('move_top_entry', {
    p_entry_id: move.entryId,
    p_tier: move.tier,
    p_before_id: move.beforeId,
  })
  if (error) throw error
  if (!Array.isArray(data)) throw new Error('Не удалось получить сохранённый топ.')
  return data as TopPlacement[]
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

// Use the canonical catalog row for all new personal entries.
async function ensureCatalogMedia(media: Media): Promise<Media> {
  if (!supabase) throw new Error('Подключите Supabase')
  const { id: _ignored, ...input } = media
  const { error: catalogError } = await supabase.from('media_catalog')
    .upsert(input, { onConflict: 'catalog_key', ignoreDuplicates: true })
  if (catalogError) throw catalogError
  const { data: catalog, error: findError } = await supabase.from('media_catalog')
    .select('*').eq('catalog_key', media.catalog_key).single()
  if (findError) throw findError
  return catalog as Media
}

// Autosave only the fields changed by the editor. Existing records do not
// require another catalog lookup, and unrelated fields/favorites are never sent.
export async function saveEntry(
  userId: string, media: Media, fields: EntryFields,
  changes: EntryChanges = fields, existingId?: string,
): Promise<Entry> {
  if (!supabase) throw new Error('Подключите Supabase')
  const updatedAt = new Date().toISOString()
  const payload = {
    ...('status' in changes ? { status: changes.status } : {}),
    ...('rating' in changes ? { rating: changes.rating } : {}),
    ...('watched_date' in changes ? { watched_date: changes.watched_date } : {}),
    ...('review' in changes ? { review: changes.review } : {}),
    updated_at: updatedAt,
  }
  if (existingId) {
    const { data, error } = await supabase.from('entries')
      .update(payload).eq('id', existingId).eq('user_id', userId)
      .select(entrySelect).single()
    if (error) throw error
    return data as unknown as Entry
  }

  const catalog = await ensureCatalogMedia(media)
  // On a concurrent insert (e.g. from another device or the chat), preserve
  // the other device's rating/note/date/favorite except for explicit edits.
  const { data: created, error: insertError } = await supabase.from('entries')
    .upsert({
      user_id: userId, media_id: catalog.id, updated_at: updatedAt,
      status: fields.status, rating: fields.rating, watched_date: fields.watched_date, review: fields.review,
    }, { onConflict: 'user_id,media_id', ignoreDuplicates: true })
    .select(entrySelect).maybeSingle()
  if (insertError) throw insertError
  if (created) return created as unknown as Entry

  const { data, error } = await supabase.from('entries')
    .update(payload).eq('user_id', userId).eq('media_id', catalog.id)
    .select(entrySelect).single()
  if (error) throw error
  return data as unknown as Entry
}

// The heart is saved independently: no draft rating, review, date or tier is written.
export async function saveEntryFavorite(
  userId: string,
  media: Media,
  favorite: boolean,
  existingId?: string,
): Promise<Entry> {
  if (!supabase) throw new Error('Подключите Supabase')

  if (existingId) {
    const { data, error } = await supabase.from('entries')
      .update({ favorite }).eq('id', existingId).eq('user_id', userId)
      .select(entrySelect).single()
    if (error) throw error
    return data as unknown as Entry
  }

  const catalog = await ensureCatalogMedia(media)
  if (favorite) {
    // A favorite outside the library starts in the watchlist, never as watched.
    // Ignore conflicts so another device's personal data is not overwritten.
    const { data, error } = await supabase.from('entries')
      .upsert({
        user_id: userId, media_id: catalog.id, status: 'planned',
        rating: null, watched_date: null, review: '', favorite: true,
      }, { onConflict: 'user_id,media_id', ignoreDuplicates: true })
      .select(entrySelect).maybeSingle()
    if (error) throw error
    if (data) return data as unknown as Entry
  }

  // The entry might have been created on another device in the meantime.
  const { data, error } = await supabase.from('entries')
    .update({ favorite }).eq('user_id', userId).eq('media_id', catalog.id)
    .select(entrySelect).single()
  if (error) throw error
  return data as unknown as Entry
}

export async function removeEntry(id: string) {
  if (!supabase) throw new Error('База не подключена')
  const { error } = await supabase.from('entries').delete().eq('id', id)
  if (error) throw error
}

const AVATAR_BUCKET = 'mnemovel-avatars'
const AVATAR_MAX_BYTES = 128 * 1024
const AVATAR_SIZE = 256

export async function prepareAvatar(file: File): Promise<Blob> {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
    throw new Error('Выбери изображение JPG, PNG или WebP.')
  }
  if (!file.size || file.size > 10 * 1024 * 1024) {
    throw new Error('Размер исходного изображения должен быть не больше 10 МБ.')
  }

  const source = URL.createObjectURL(file)
  try {
    const image = new Image()
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve()
      image.onerror = () => reject(new Error('Не удалось открыть изображение.'))
      image.src = source
    })
    const { naturalWidth: width, naturalHeight: height } = image
    if (!width || !height || width * height > 40_000_000) {
      throw new Error('Слишком большое или повреждённое изображение.')
    }

    // Crop the centre, resize, and re-encode. No original EXIF data is uploaded.
    const side = Math.min(width, height)
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = AVATAR_SIZE
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('Браузер не поддерживает обработку изображений.')
    ctx.fillStyle = '#EEF2F7'
    ctx.fillRect(0, 0, AVATAR_SIZE, AVATAR_SIZE)
    ctx.drawImage(image, (width - side) / 2, (height - side) / 2, side, side,
      0, 0, AVATAR_SIZE, AVATAR_SIZE)

    for (const quality of [0.88, 0.72, 0.55]) {
      const jpeg = await new Promise<Blob | null>(resolve =>
        canvas.toBlob(resolve, 'image/jpeg', quality),
      )
      if (jpeg && jpeg.type === 'image/jpeg' && jpeg.size > 0 && jpeg.size <= AVATAR_MAX_BYTES) {
        return jpeg
      }
    }
    throw new Error('Не удалось сжать изображение до 128 КБ.')
  } finally {
    URL.revokeObjectURL(source)
  }
}

function isOwnAvatarPath(id: string, path: string | null | undefined): path is string {
  if (!path || !path.startsWith(id + '/')) return false
  return /^[0-9a-f-]{36}[.]jpg$/.test(path.slice(id.length + 1))
}

export async function downloadAvatar(path: string): Promise<Blob> {
  if (!supabase) throw new Error('База не подключена')
  const { data, error } = await supabase.storage.from(AVATAR_BUCKET).download(path)
  if (error) throw error
  return data
}

async function cleanupAvatar(id: string, path: string | null | undefined) {
  if (!supabase || !isOwnAvatarPath(id, path)) return
  try {
    const { error } = await supabase.storage.from(AVATAR_BUCKET).remove([path])
    if (error) console.warn('Не удалось удалить неиспользуемую аватарку.')
  } catch {
    console.warn('Не удалось удалить неиспользуемую аватарку.')
  }
}

export async function updateProfile(profile: Profile, avatarChange?: AvatarChange): Promise<Profile> {
  if (!supabase) throw new Error('База не подключена')
  const { id, username, display_name, bio, is_public } = profile
  const fields: Pick<Profile, 'username' | 'display_name' | 'bio' | 'is_public' | 'avatar_path' | 'allow_messages' | 'share_activity'> = {
    username, display_name, bio, is_public,
  }
  if (profile.allow_messages !== undefined) fields.allow_messages = profile.allow_messages
  if (profile.share_activity !== undefined) fields.share_activity = profile.share_activity
  let previous: string | null = null
  let uploaded: string | null = null

  if (avatarChange !== undefined) {
    const latest = await fetchProfile(id)
    if (!latest) throw new Error('Профиль не найден.')
    previous = latest.avatar_path ?? null
    if (avatarChange === null) {
      fields.avatar_path = null
    } else {
      if (avatarChange.type !== 'image/jpeg' || !avatarChange.size || avatarChange.size > AVATAR_MAX_BYTES) {
        throw new Error('Недопустимый размер или формат аватарки.')
      }
      uploaded = id + '/' + crypto.randomUUID() + '.jpg'
      const { error } = await supabase.storage.from(AVATAR_BUCKET).upload(uploaded, avatarChange, {
        contentType: 'image/jpeg',
        cacheControl: '60',
        upsert: false,
      })
      if (error) {
        await cleanupAvatar(id, uploaded)
        throw error
      }
      fields.avatar_path = uploaded
    }
  }

  // The previous file stays available until the profile has been saved successfully.
  let saved: Profile
  try {
    let query = supabase.from('profiles').update(fields).eq('id', id)
    if (avatarChange !== undefined) {
      query = previous === null ? query.is('avatar_path', null) : query.eq('avatar_path', previous)
    }
    const { data, error } = await query.select('*').single()
    if (error) throw error
    saved = data as Profile
  } catch (error) {
    if (uploaded) {
      // The DELETE policy refuses removal of the active avatar, even after an uncertain response.
      await cleanupAvatar(id, uploaded)
    }
    throw error
  }
  if (avatarChange !== undefined && previous !== saved.avatar_path) {
    await cleanupAvatar(id, previous)
  }
  return saved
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

// A short in-memory cache prevents repeated requests when reopening the same film.
// No TMDB keys, additional catalogue rows or images are stored on the client disk.
const extrasCache = new Map<string, { expires: number; details: MediaExtrasData }>()
const extrasPending = new Map<string, Promise<MediaExtrasData>>()
const EXTRAS_LIMIT = 48
const EXTRAS_TTL = 15 * 60_000

export function fetchMediaExtras(media: Pick<Media, 'catalog_key' | 'type'>): Promise<MediaExtrasData> {
  const key = media.type + ':' + media.catalog_key
  const cached = extrasCache.get(key)
  if (cached) {
    extrasCache.delete(key)
    if (cached.expires > Date.now()) {
      extrasCache.set(key, cached)
      return Promise.resolve(cached.details)
    }
  }
  const pending = extrasPending.get(key)
  if (pending) return pending
  const request = invokeCatalog<{ details: MediaExtrasData }>({
    action: 'details', key: media.catalog_key, type: media.type,
  }).then(({ details }) => {
    if (!details || typeof details.available !== 'boolean' ||
        !Array.isArray(details.cast) || !Array.isArray(details.crew) || !Array.isArray(details.similar)) {
      throw new Error('Не удалось получить дополнительные сведения.')
    }
    extrasCache.set(key, { expires: Date.now() + (details.available ? EXTRAS_TTL : 120_000), details })
    while (extrasCache.size > EXTRAS_LIMIT) {
      const oldest = extrasCache.keys().next().value
      if (oldest === undefined) break
      extrasCache.delete(oldest)
    }
    return details
  }).finally(() => extrasPending.delete(key))
  extrasPending.set(key, request)
  return request
}

// Recommendations are transient: no inserts into the shared or personal catalog.
export async function fetchTonightRecommendations(profile: TonightRequest): Promise<TonightCandidate[]> {
  const { items } = await invokeCatalog<{ items: TonightCandidate[] }>({ action: 'tonight-personalized', ...profile })
  if (!Array.isArray(items)) throw new Error('Не удалось получить рекомендации.')
  return items
}
