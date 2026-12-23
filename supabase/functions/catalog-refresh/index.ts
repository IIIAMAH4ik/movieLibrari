import { createClient } from 'npm:@supabase/supabase-js@2'

type MediaType = 'movie' | 'tv'
type Claim = { media_id: string; tmdb_key: string; lease_id: string }
type Metadata = {
  catalog_key: string
  type: MediaType
  title: string
  year: number | null
  poster: string | null
  genres: string[]
  runtime: number | null
  overview: string
  creator: string
}

const BATCH_SIZE = 20
const CONCURRENCY = 4
const TIMEOUT_MS = 8000
const KEY_PATTERN = /^tmdb:(movie|tv):([1-9][0-9]{0,11})$/
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const STOP_CODES = new Set(['TMDB_HTTP_429', 'TMDB_HTTP_401', 'TMDB_HTTP_403'])
const genreNames: Record<number, string> = {
  28: 'Боевик', 12: 'Приключения', 16: 'Мультфильм', 35: 'Комедия', 80: 'Криминал',
  99: 'Документальный', 18: 'Драма', 10751: 'Семейный', 14: 'Фэнтези', 36: 'История',
  27: 'Ужасы', 10402: 'Музыка', 9648: 'Детектив', 10749: 'Мелодрама', 878: 'Фантастика',
  53: 'Триллер', 10752: 'Военный', 37: 'Вестерн', 10759: 'Боевик и приключения',
  10765: 'Фантастика и фэнтези', 10768: 'Война и политика', 10762: 'Детский',
  10763: 'Новости', 10764: 'Реалити-шоу', 10766: 'Мыльная опера', 10767: 'Ток-шоу',
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  })
}

class RefreshError extends Error {
  constructor(readonly code: string) { super(code) }
}

function validClaim(value: unknown): value is Claim {
  if (!value || typeof value !== 'object') return false
  const claim = value as Claim
  return typeof claim.media_id === 'string' && UUID_PATTERN.test(claim.media_id)
    && typeof claim.lease_id === 'string' && UUID_PATTERN.test(claim.lease_id)
    && typeof claim.tmdb_key === 'string' && KEY_PATTERN.test(claim.tmdb_key)
}

function mapDetails(value: unknown, key: string): Metadata {
  const match = KEY_PATTERN.exec(key)
  if (!match || !value || typeof value !== 'object') {
    throw new RefreshError('INVALID_TMDB_RESPONSE')
  }
  const type = match[1] as MediaType
  const item = value as Record<string, any>
  const title = (type === 'movie' ? item.title : item.name)
  const date = type === 'movie' ? item.release_date : item.first_air_date
  const crew = type === 'movie' ? item.credits?.crew : item.created_by

  // Не заменяем данные частичным/битым HTTP 200 ответом.
  if (item.id !== Number(match[2]) || item.adult === true
      || typeof title !== 'string' || !title.trim()
      || typeof item.overview !== 'string'
      || !Array.isArray(item.genres)
      || !Array.isArray(crew)
      || !('poster_path' in item) || (item.poster_path !== null && typeof item.poster_path !== 'string')
      || typeof date !== 'string') {
    throw new RefreshError('INVALID_TMDB_RESPONSE')
  }

  const year = Number(date.slice(0, 4))
  const runtime = type === 'movie' ? item.runtime : item.episode_run_time?.[0]
  const genres = item.genres.map((g: { id?: number; name?: string }) =>
    g && typeof g.id === 'number' && typeof g.name === 'string' ? genreNames[g.id] ?? g.name : null,
  )
  if (genres.some((g: unknown) => g === null)) throw new RefreshError('INVALID_TMDB_RESPONSE')

  const people = crew
    .filter((p: any) => p && (type === 'tv' || p.job === 'Director') && typeof p.name === 'string')
    .map((p: any) => p.name.trim()).filter(Boolean)

  if (item.poster_path !== null && !/^\/[\w.-]+$/.test(item.poster_path)) {
    throw new RefreshError('INVALID_TMDB_RESPONSE')
  }

  return {
    catalog_key: key,
    type,
    title: Array.from(title.trim()).slice(0, 200).join(''),
    year: Number.isInteger(year) && year >= 1888 && year <= 2100 ? year : null,
    poster: item.poster_path ? 'https://image.tmdb.org/t/p/w500' + item.poster_path : null,
    genres: [...new Set(genres.filter((g): g is string => typeof g === 'string'))],
    runtime: typeof runtime === 'number' && Number.isFinite(runtime) && runtime >= 1 && runtime <= 10000
      ? Math.round(runtime) : null,
    overview: item.overview,
    creator: [...new Set<string>(people)].join(', '),
  }
}

async function fetchMetadata(claim: Claim, tmdbToken: string): Promise<Metadata> {
  const match = KEY_PATTERN.exec(claim.tmdb_key)
  if (!match) throw new RefreshError('INVALID_CATALOG_KEY')

  const url = new URL('https://api.themoviedb.org/3/' + match[1] + '/' + match[2])
  url.search = new URLSearchParams({ language: 'ru-RU', append_to_response: 'credits' }).toString()
  let response: Response
  try {
    response = await fetch(url, {
      headers: { Authorization: 'Bearer ' + tmdbToken, Accept: 'application/json' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
  } catch (error) {
    const name = error instanceof Error ? error.name : ''
    throw new RefreshError(name === 'TimeoutError' || name === 'AbortError' ? 'TMDB_TIMEOUT' : 'TMDB_NETWORK')
  }

  if (!response.ok) throw new RefreshError('TMDB_HTTP_' + response.status)
  const data = await response.json().catch(() => null)
  return mapDetails(data, claim.tmdb_key)
}

Deno.serve(async req => {
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405)

  // JWT-проверка шлюза отключена только для этого служебного webhook.
  // Секрет из Vault проверяется до получения задач и любых вызовов TMDB.
  const token = req.headers.get('x-catalog-refresh-token') ?? ''
  if (!/^[0-9a-f]{64}$/.test(token)) return json({ error: 'Unauthorized' }, 401)

  const url = Deno.env.get('SUPABASE_URL')
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  const tmdbToken = Deno.env.get('TMDB_READ_TOKEN')
  if (!url || !serviceKey || !tmdbToken) return json({ error: 'Refresh not configured' }, 503)

  const db = createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: (input, init) => fetch(input, {
      ...init, signal: init?.signal
        ? AbortSignal.any([init.signal, AbortSignal.timeout(TIMEOUT_MS)])
        : AbortSignal.timeout(TIMEOUT_MS),
    }) },
  })

  try {
    const auth = await db.rpc('cinestats_verify_refresh_token', { p_token: token })
    if (auth.error) return json({ error: 'Authorization check unavailable' }, 503)
    if (auth.data !== true) return json({ error: 'Unauthorized' }, 401)

    const claimed = await db.rpc('cinestats_claim_catalog_refresh', { p_limit: BATCH_SIZE })
    if (claimed.error || !Array.isArray(claimed.data)) {
      return json({ error: 'Could not claim refresh batch' }, 503)
    }
    if (!claimed.data.every(validClaim) || claimed.data.length > BATCH_SIZE) {
      return json({ error: 'Invalid refresh batch' }, 503)
    }

    const claims: Claim[] = claimed.data
    let updated = 0
    let failed = 0
    let writeFailed = 0
    let stopCode: string | null = null

    async function finish(claim: Claim, item: Metadata | null, errorCode: string | null) {
      try {
        const result = await db.rpc('cinestats_finish_catalog_refresh', {
          p_media_id: claim.media_id,
          p_tmdb_key: claim.tmdb_key,
          p_lease_id: claim.lease_id,
          p_item: item,
          p_error: errorCode,
        })
        return !result.error && result.data === true
      } catch { return false }
    }

    // По четыре одновременных запроса; прекращаем новые обращения к TMDB
    // при HTTP 429 или недействительном ключе. Остальные задачи переносятся.
    for (let offset = 0; offset < claims.length; offset += CONCURRENCY) {
      const batch = claims.slice(offset, offset + CONCURRENCY)
      await Promise.all(batch.map(async claim => {
        if (stopCode) {
          failed++
          if (!await finish(claim, null, stopCode)) writeFailed++
          return
        }

        let metadata: Metadata
        try {
          metadata = await fetchMetadata(claim, tmdbToken!)
        } catch (error) {
          const code = error instanceof RefreshError ? error.code : 'TMDB_NETWORK'
          if (STOP_CODES.has(code)) stopCode = code
          failed++
          if (!await finish(claim, null, code)) writeFailed++
          return
        }

        if (await finish(claim, metadata, null)) updated++
        else {
          failed++
          writeFailed++
          // Если запись в БД не удалась, пытаемся освободить аренду с ошибкой.
          // При недоступной БД аренда истечёт сама и карточка попадёт в следующий пакет.
          await finish(claim, null, 'DB_WRITE_FAILED')
        }
      }))
    }

    // Только агрегированные результаты: не логируем токены и данные карточек.
    const result = { claimed: claims.length, updated, failed, writeFailed }
    console.log('CineStats catalog refresh', JSON.stringify(result))
    return json(result, failed ? 207 : 200)
  } catch {
    return json({ error: 'Refresh temporarily unavailable' }, 503)
  }
})
