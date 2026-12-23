import { createClient } from 'npm:@supabase/supabase-js@2'

type MediaType = 'movie' | 'tv'
type Card = {
  catalog_key: string
  title: string
  type: MediaType
  year: number | null
  poster: string | null
  genres: string[]
  runtime: number | null
  overview: string
  creator: string
}

type TmdbItem = {
  id: number
  media_type?: string
  adult?: boolean
  title?: string
  name?: string
  release_date?: string
  first_air_date?: string
  poster_path?: string | null
  genre_ids?: number[]
  genres?: { id: number; name: string }[]
  overview?: string
  runtime?: number
  episode_run_time?: number[]
  created_by?: { name: string }[]
  credits?: { crew?: { job: string; name: string }[] }
}

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const genreNames: Record<number, string> = {
  28: 'Боевик', 12: 'Приключения', 16: 'Мультфильм', 35: 'Комедия', 80: 'Криминал',
  99: 'Документальный', 18: 'Драма', 10751: 'Семейный', 14: 'Фэнтези', 36: 'История',
  27: 'Ужасы', 10402: 'Музыка', 9648: 'Детектив', 10749: 'Мелодрама', 878: 'Фантастика',
  53: 'Триллер', 10752: 'Военный', 37: 'Вестерн', 10759: 'Боевик и приключения',
  10765: 'Фантастика и фэнтези', 10768: 'Война и политика', 10762: 'Детский',
  10763: 'Новости', 10764: 'Реалити-шоу', 10766: 'Мыльная опера', 10767: 'Ток-шоу',
}
function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })
}

function mapCard(item: TmdbItem, type: MediaType): Card | null {
  const title = (type === 'movie' ? item.title : item.name)?.trim()
  if (!title || !Number.isSafeInteger(item.id) || item.id <= 0 || item.adult) return null
  const year = Number((type === 'movie' ? item.release_date : item.first_air_date)?.slice(0, 4))
  const runtime = type === 'movie' ? item.runtime : item.episode_run_time?.[0]
  const genres = item.genres
    ? item.genres.map(g => genreNames[g.id] ?? g.name)
    : (item.genre_ids ?? []).map(id => genreNames[id]).filter(Boolean)
  const creator = type === 'movie'
    ? (item.credits?.crew ?? []).filter(p => p.job === 'Director').map(p => p.name).join(', ')
    : (item.created_by ?? []).map(p => p.name).join(', ')
  return {
    catalog_key: `tmdb:${type}:${item.id}`,
    title: title.slice(0, 200),
    type,
    year: year >= 1888 && year <= 2100 ? year : null,
    poster: item.poster_path && /^\/[\w.-]+$/.test(item.poster_path)
      ? 'https://image.tmdb.org/t/p/w500' + item.poster_path : null,
    genres: [...new Set(genres)],
    runtime: runtime && runtime > 0 && runtime <= 10000 ? Math.round(runtime) : null,
    overview: item.overview ?? '',
    creator,
  }
}

async function tmdb<T>(path: string, params: Record<string, string> = {}): Promise<T> {
  const url = new URL('https://api.themoviedb.org/3/' + path)
  url.search = new URLSearchParams({ language: 'ru-RU', ...params }).toString()
  const res = await fetch(url, {
    headers: { Authorization: 'Bearer ' + Deno.env.get('TMDB_READ_TOKEN'), Accept: 'application/json' },
    signal: AbortSignal.timeout(15000),
  })
  if (!res.ok) throw new Error(`TMDB: HTTP ${res.status}`)
  return await res.json() as T
}

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405)

  const url = Deno.env.get('SUPABASE_URL')
  const anon = Deno.env.get('SUPABASE_ANON_KEY')
  const service = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  const authorization = req.headers.get('Authorization') ?? ''
  if (!url || !anon || !service) return json({ error: 'Настройка Supabase неполная' }, 503)
  if (!authorization.startsWith('Bearer ')) return json({ error: 'Требуется вход' }, 401)

  // Верифицируем сессию на сервере даже при отключённой проверке JWT шлюзом.
  const authClient = createClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false } })
  const { data: authData, error: authError } = await authClient.auth.getUser(authorization.slice(7))
  if (authError || !authData.user) return json({ error: 'Требуется действительный аккаунт' }, 401)
  const canSeed = authData.user.id === Deno.env.get('CATALOG_ADMIN_USER_ID')
  const configured = Boolean(Deno.env.get('TMDB_READ_TOKEN'))
  const db = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } })

  try {
    const body = await req.json()
    if (body.action === 'status') return json({ configured, canSeed })
    if (!configured) return json({ error: 'TMDB_READ_TOKEN не настроен' }, 503)

    if (body.action === 'search' || body.action === 'resolve') {
      const { data: allowed, error } = await db.rpc('consume_catalog_request', { p_user: authData.user.id })
      if (error) throw new Error('Не удалось проверить лимит запросов')
      if (!allowed) return json({ error: 'Слишком много запросов. Подождите минуту.' }, 429)
    }

    if (body.action === 'search') {
      const query = typeof body.query === 'string' ? body.query.trim() : ''
      if (query.length < 2 || query.length > 120) return json({ items: [] })
      const data = await tmdb<{ results: TmdbItem[] }>('search/multi', { query, include_adult: 'false' })
      const cards = data.results
        .filter(r => r.media_type === 'movie' || r.media_type === 'tv')
        .map(r => mapCard(r, r.media_type as MediaType))
        .filter((r): r is Card => r !== null)
        .slice(0, 20)
      // Уже привязанные TMDB ID возвращают существующую карточку.
      const keys = cards.map(c => c.catalog_key)
      if (keys.length === 0) return json({ items: [] })
      const { data: aliases, error } = await db.from('catalog_aliases')
        .select('alias_key, media:media_catalog(*)').in('alias_key', keys)
      if (error) throw new Error('Не удалось сопоставить каталог')
      const canonical = new Map<string, unknown>((aliases ?? []).map(a => [a.alias_key, a.media]))
      return json({ items: cards.map(c => canonical.get(c.catalog_key) ?? { ...c, id: c.catalog_key }) })
    }

    if (body.action === 'resolve') {
      const match = typeof body.key === 'string' ? /^tmdb:(movie|tv):([1-9][0-9]{0,11})$/.exec(body.key) : null
      if (!match) return json({ error: 'Неверный идентификатор' }, 400)
      const [, type, id] = match
      const item = await tmdb<TmdbItem>(`${type}/${id}`, { append_to_response: 'credits' })
      const card = mapCard(item, type as MediaType)
      if (!card) return json({ error: 'Карточка недоступна' }, 404)
      const { error } = await db.rpc('merge_tmdb_catalog', { p_items: [card] })
      if (error) throw new Error('Не удалось сохранить карточку каталога')
      const { data, error: readError } = await db.from('catalog_aliases')
        .select('media:media_catalog(*)').eq('alias_key', card.catalog_key).single()
      if (readError || !data?.media) throw new Error('Не удалось получить карточку каталога')
      return json({ item: data.media })
    }

    if (body.action === 'seed') {
      if (!canSeed) return json({ error: 'Пополнение доступно только владельцу' }, 403)
      const page = Number(body.page)
      if (!Number.isInteger(page) || page < 1 || page > 15) return json({ error: 'Неверная страница' }, 400)
      const lists = [
        ['movie', 'popular'], ['movie', 'top_rated'],
        ['tv', 'popular'], ['tv', 'top_rated'],
      ] as const
      const chunks = await Promise.all(lists.map(async ([type, list]) => {
        const data = await tmdb<{ results: TmdbItem[] }>(`${type}/${list}`, { page: String(page) })
        return data.results.map(r => mapCard(r, type)).filter((r): r is Card => Boolean(r?.poster))
      }))
      const cards = [...new Map(chunks.flat().map(c => [c.catalog_key, c])).values()]
      const { data, error } = await db.rpc('merge_tmdb_catalog', { p_items: cards })
      if (error) throw new Error('Не удалось пополнить общий каталог')
      return json({ processed: data })
    }

    return json({ error: 'Неизвестное действие' }, 400)
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Ошибка каталога'
    // Не отправляем наружу токены, URL базы и подробности внутренних ошибок.
    const safe = /^TMDB: HTTP \d+$/.test(message) || /^(Не удалось |Ошибка каталога)/.test(message)
    return json({ error: safe ? message : 'Ошибка каталога. Попробуйте позже.' }, 502)
  }
})
