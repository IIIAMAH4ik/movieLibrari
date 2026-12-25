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

type TmdbPerson = {
  id?: number
  name?: string
  original_name?: string
  profile_path?: string | null
  character?: string
  order?: number
  job?: string
  roles?: { character?: string; episode_count?: number }[]
  jobs?: { job?: string; episode_count?: number }[]
}
type TmdbCredits = { cast?: TmdbPerson[]; crew?: TmdbPerson[] }
type CreditPerson = { id: number; name: string; photo: string | null; role: string }

type TmdbItem = {
  id: number
  media_type?: string
  adult?: boolean
  title?: string
  name?: string
  release_date?: string
  first_air_date?: string
  poster_path?: string | null
  backdrop_path?: string | null
  genre_ids?: number[]
  genres?: { id: number; name: string }[]
  overview?: string
  runtime?: number
  episode_run_time?: number[]
  created_by?: TmdbPerson[]
  credits?: TmdbCredits
  aggregate_credits?: TmdbCredits
  recommendations?: { results?: TmdbItem[] }
  similar?: { results?: TmdbItem[] }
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

// Compact public metadata only. No cast, crew or recommendation rows are written
// to Supabase and no images are downloaded into storage.
const crewRoles: Record<string, string> = {
  Creator: 'Создатель',
  Director: 'Режиссёр',
  Screenplay: 'Сценарист',
  Writer: 'Сценарист',
  'Teleplay': 'Сценарист',
  'Original Story': 'Автор сюжета',
  Story: 'Автор сюжета',
  'Director of Photography': 'Оператор-постановщик',
  'Original Music Composer': 'Композитор',
  Composer: 'Композитор',
  Producer: 'Продюсер',
  'Executive Producer': 'Исполнительный продюсер',
  Editor: 'Монтажёр',
  'Production Design': 'Художник-постановщик',
  'Costume Design': 'Художник по костюмам',
}

function photoUrl(path: string | null | undefined) {
  return typeof path === 'string' && /^\/[A-Za-z0-9_.-]+$/.test(path)
    ? 'https://image.tmdb.org/t/p/w185' + path : null
}

function personCard(person: TmdbPerson, role: string): CreditPerson | null {
  const name = (person.name || person.original_name || '').trim()
  if (!Number.isSafeInteger(person.id) || Number(person.id) <= 0 || !name) return null
  return { id: person.id!, name: name.slice(0, 160), photo: photoUrl(person.profile_path), role: role.slice(0, 240) }
}

function uniqueText(values: (string | undefined)[]) {
  return [...new Set(values.map(x => x?.trim()).filter((x): x is string => Boolean(x)))]
}

function mapCast(credits: TmdbCredits): CreditPerson[] {
  const people = new Map<number, CreditPerson>()
  for (const person of [...(credits.cast ?? [])].sort((a,b) => (a.order ?? 9999) - (b.order ?? 9999))) {
    const roles = uniqueText([person.character, ...(person.roles ?? [])
      .slice().sort((a,b) => (b.episode_count ?? 0) - (a.episode_count ?? 0)).map(r => r.character)])
    const card = personCard(person, roles.slice(0, 3).join(' / ') || 'Актёр')
    if (!card) continue
    const older = people.get(card.id)
    if (older) {
      older.role = uniqueText([older.role, card.role]).join(' / ').slice(0, 240)
      if (!older.photo) older.photo = card.photo
    } else people.set(card.id, card)
  }
  return [...people.values()].slice(0, 12)
}

function mapCrew(credits: TmdbCredits, creators: TmdbPerson[]): CreditPerson[] {
  const priorities = Object.keys(crewRoles)
  const people = new Map<number, { person: TmdbPerson; jobs: Set<string> }>()
  const candidates = [...creators.map(p => ({ ...p, job: 'Creator' })), ...(credits.crew ?? [])]
  for (const person of candidates) {
    if (!personCard(person, '')) continue
    const jobs = uniqueText([person.job, ...(person.jobs ?? []).map(j => j.job)])
      .filter(j => Object.hasOwn(crewRoles, j))
    if (!jobs.length) continue
    const existing = people.get(person.id!)
    if (existing) {
      jobs.forEach(j => existing.jobs.add(j))
      if (!existing.person.profile_path && person.profile_path) existing.person = person
    } else people.set(person.id!, { person, jobs: new Set(jobs) })
  }
  const ranked = [...people.values()].map(p => ({
    ...p, jobs: [...p.jobs].sort((a,b) => priorities.indexOf(a) - priorities.indexOf(b)),
  })).sort((a,b) => priorities.indexOf(a.jobs[0]) - priorities.indexOf(b.jobs[0]))

  // Lead with one person per major craft, then fill remaining slots in priority
  // order. Large TV crews should not crowd out the composer or cinematographer.
  const selected = new Map<number, typeof ranked[number]>()
  for (const job of priorities) {
    const member = ranked.find(p => p.jobs.includes(job))
    if (member && selected.size < 10) selected.set(member.person.id!, member)
  }
  for (const member of ranked) {
    if (selected.size >= 10) break
    selected.set(member.person.id!, member)
  }
  return [...selected.values()].map(p => personCard(p.person,
    uniqueText(p.jobs.map(j => crewRoles[j])).slice(0, 3).join(' · '))!)
}

function mapDetails(item: TmdbItem, type: MediaType) {
  const credits = type === 'tv' ? item.aggregate_credits ?? item.credits ?? {} : item.credits ?? {}
  const cards = new Map<string, Card & { id: string }>()
  for (const related of [...(item.recommendations?.results ?? []), ...(item.similar?.results ?? [])]) {
    if (related.id === item.id || (related.media_type && related.media_type !== type)) continue
    const card = mapCard(related, type)
    if (!card || cards.has(card.catalog_key)) continue
    cards.set(card.catalog_key, { ...card, id: card.catalog_key, overview: card.overview.slice(0, 2400),
      poster: card.poster?.replace('/w500/', '/w342/') ?? null })
    if (cards.size >= 6) break
  }
  return {
    available: true,
    backdrop: typeof item.backdrop_path === 'string' && /^\/[A-Za-z0-9_.-]+$/.test(item.backdrop_path)
      ? 'https://image.tmdb.org/t/p/w780' + item.backdrop_path : null,
    cast: mapCast(credits),
    crew: mapCrew(credits, type === 'tv' ? item.created_by ?? [] : []),
    similar: [...cards.values()],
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

    if (body.action === 'search' || body.action === 'resolve' || body.action === 'details') {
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

    if (body.action === 'details') {
      const key = typeof body.key === 'string' ? body.key : ''
      const type = body.type
      if (!key || key.length > 512 || (type !== 'movie' && type !== 'tv')) {
        return json({ error: 'Неверный идентификатор' }, 400)
      }
      const keyPattern = /^tmdb:(movie|tv):([1-9][0-9]{0,11})$/
      let match = keyPattern.exec(key)
      if (match && match[1] !== type) return json({ error: 'Неверный тип карточки' }, 400)
      if (!match && key.startsWith('tmdb:')) return json({ error: 'Неверный идентификатор' }, 400)
      if (!match) {
        // Old Kinopoisk/manual cards are resolved only through a verified alias;
        // never guess a TMDB film from a similar title.
        const { data: row, error } = await db.from('media_catalog')
          .select('id').eq('catalog_key', key).eq('type', type).maybeSingle()
        if (error) throw new Error('Не удалось сопоставить каталог')
        if (row) {
          const { data: aliases, error: aliasError } = await db.from('catalog_aliases')
            .select('alias_key').eq('media_id', row.id).like('alias_key', 'tmdb:' + type + ':%').limit(2)
          if (aliasError) throw new Error('Не удалось сопоставить каталог')
          if (aliases?.length === 1) match = keyPattern.exec(aliases[0].alias_key)
        }
      }
      if (!match) return json({ details: { available: false, cast: [], crew: [], similar: [] } })
      const id = match[2]
      const append = type === 'tv' ? 'aggregate_credits,recommendations,similar' : 'credits,recommendations,similar'
      const item = await tmdb<TmdbItem>(`${type}/${id}`, { append_to_response: append })
      if (item.adult || item.id !== Number(id)) return json({ details: { available: false, cast: [], crew: [], similar: [] } })
      return json({ details: mapDetails(item, type) })
    }

    if (body.action === 'tonight') {
      // Only a bounded set of movie seeds is accepted; each TMDB request consumes
      // the same per-account quota as search/details. No catalog rows are inserted.
      const keys = body.keys
      if (!Array.isArray(keys) || keys.length < 1 || keys.length > 5 ||
          keys.some(key => typeof key !== 'string' || !key || key.length > 512)) {
        return json({ error: 'Неверный список фильмов' }, 400)
      }
      // Even alias-only or unknown seed requests consume one quota unit.
      const firstQuota = await db.rpc('consume_catalog_request', { p_user: authData.user.id })
      if (firstQuota.error) throw new Error('Не удалось проверить лимит запросов')
      if (!firstQuota.data) return json({ error: 'Слишком много запросов. Подождите минуту.' }, 429)
      const pattern = /^tmdb:movie:([1-9][0-9]{0,11})$/
      const ids = new Set<string>()
      for (const key of new Set<string>(keys)) {
        let match = pattern.exec(key)
        if (!match && !key.startsWith('tmdb:')) {
          const { data: row, error } = await db.from('media_catalog')
            .select('id').eq('catalog_key', key).eq('type', 'movie').maybeSingle()
          if (error) throw new Error('Не удалось сопоставить каталог')
          if (row) {
            const { data: aliases, error: aliasError } = await db.from('catalog_aliases')
              .select('alias_key').eq('media_id', row.id).like('alias_key', 'tmdb:movie:%').limit(2)
            if (aliasError) throw new Error('Не удалось сопоставить каталог')
            if (aliases?.length === 1) match = pattern.exec(aliases[0].alias_key)
          }
        }
        if (match) ids.add(match[1])
      }
      if (!ids.size) return json({ items: [] })
      // Reserve quota before launching upstream requests; on a partially
      // exhausted quota, return the available subset rather than retrying.
      const permitted: string[] = []
      for (const id of ids) {
        if (!permitted.length) { permitted.push(id); continue }
        const { data: allowed, error } = await db.rpc('consume_catalog_request', { p_user: authData.user.id })
        if (error) throw new Error('Не удалось проверить лимит запросов')
        if (!allowed) break
        permitted.push(id)
      }
      const now = new Date().toISOString().slice(0, 10)
      const fetched = await Promise.allSettled(permitted.map(async id => {
        const item = await tmdb<TmdbItem>('movie/' + id, { append_to_response: 'recommendations,similar' })
        if (item.adult || item.id !== Number(id)) return []
        const cards = new Map<string, Card>()
        for (const related of [...(item.recommendations?.results ?? []), ...(item.similar?.results ?? [])]) {
          if (ids.has(String(related.id)) || (related.media_type && related.media_type !== 'movie') ||
              !related.release_date || related.release_date > now) continue
          const card = mapCard(related, 'movie')
          if (!card || !card.poster || cards.has(card.catalog_key)) continue
          cards.set(card.catalog_key, { ...card, overview: card.overview.slice(0, 1500) })
          if (cards.size >= 24) break
        }
        return [...cards.values()]
      }))
      const lists = fetched.flatMap(result => result.status === 'fulfilled' ? [result.value] : [])
      if (!lists.length) throw new Error('Ошибка каталога. Попробуйте позже.')
      // Round-robin across seed movies: suggestions from a single franchise
      // should not monopolize the session. The client filters the entire library.
      const cards = new Map<string, Card>()
      for (let i = 0; i < 24; i++) {
        for (const list of lists) {
          const card = list[i]
          if (card && !cards.has(card.catalog_key)) cards.set(card.catalog_key, card)
        }
      }
      if (!cards.size) return json({ items: [] })
      const candidates = [...cards.values()]
      const { data: aliases, error } = await db.from('catalog_aliases')
        .select('alias_key, media_id').in('alias_key', candidates.map(card => card.catalog_key))
      if (error) throw new Error('Не удалось сопоставить каталог')
      const canonical = new Map<string, string>((aliases ?? []).map(row => [row.alias_key, row.media_id]))
      // Preserve the TMDB key for links, but return the canonical UUID for
      // deduplication against older Kinopoisk/imported cards.
      return json({ items: candidates.map(card => ({
        ...card, id: canonical.get(card.catalog_key) ?? card.catalog_key,
      })) })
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
