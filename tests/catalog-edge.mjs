import assert from 'node:assert/strict'
import fs from 'node:fs'
import ts from 'typescript'

const src = fs.readFileSync(new URL('../supabase/functions/catalog-search/index.ts', import.meta.url), 'utf8')
  .replace(/^import .*\n/, '')
const { outputText, diagnostics } = ts.transpileModule(src, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
  reportDiagnostics: true,
})
assert.equal(diagnostics?.filter(d => d.category === ts.DiagnosticCategory.Error).length ?? 0, 0)
let handler
let userId = 'owner'
let validUser = true
let rateAllowed = true
let merged = []
const env = {
  SUPABASE_URL: 'https://example.invalid',
  SUPABASE_ANON_KEY: 'test-anon',
  SUPABASE_SERVICE_ROLE_KEY: 'test-server',
  TMDB_READ_TOKEN: 'test-tmdb',
  CATALOG_ADMIN_USER_ID: 'owner',
}
const film = { id: 42, title: 'Тестовый фильм', media_type: 'movie', release_date: '2001-01-01',
  poster_path: '/poster.jpg', genre_ids: [18], overview: 'Описание', runtime: 100,
  credits: { crew: [{ job: 'Director', name: 'Режиссёр' }] } }
const canonical = { id: '00000000-0000-4000-8000-000000000042', catalog_key: 'kinopoisk:movie:42', title: film.title }
const createClient = (_url, key) => {
  if (key === 'test-anon') return { auth: { getUser: async () => ({
    data: { user: validUser ? { id: userId } : null }, error: validUser ? null : { message: 'invalid' },
  }) } }
  return {
    rpc: async (name, args) => {
      if (name === 'consume_catalog_request') return { data: rateAllowed, error: null }
      assert.equal(name, 'merge_tmdb_catalog')
      merged = args.p_items
      return { data: merged.length, error: null }
    },
    from: table => {
      assert.equal(table, 'catalog_aliases')
      const q = {
        select: () => q,
        in: async () => ({ data: [{ alias_key: 'tmdb:movie:42', media: canonical }], error: null }),
        eq: () => q,
        single: async () => ({ data: { media: canonical }, error: null }),
      }
      return q
    },
  }
}
const fakeFetch = async (url, opts) => {
  assert.ok(String(url).startsWith('https://api.themoviedb.org/3/'))
  assert.equal(opts.headers.Authorization, 'Bearer test-tmdb')
  if (String(url).includes('search/multi')) {
    return Response.json({ results: [film, { ...film, id: 43, title: 'Другой фильм' },
      { ...film, id: 99, adult: true }, { id: 777, media_type: 'person' }] })
  }
  if (String(url).includes('/movie/42?')) return Response.json(film)
  if (String(url).includes('/tv/')) return Response.json({ results: [{
    id: 98, name: 'Тестовый сериал', first_air_date: '2001-01-01', poster_path: '/tv.jpg',
  }] })
  return Response.json({ results: [film, { ...film, id: 777, poster_path: null }] })
}
new Function('createClient', 'Deno', 'fetch', outputText)(
  createClient, { serve: fn => { handler = fn }, env: { get: k => env[k] } }, fakeFetch,
)
async function call(body, token = 'test-jwt') {
  const headers = { 'Content-Type': 'application/json' }
  if (token) headers.Authorization = 'Bearer ' + token
  const response = await handler(new Request('https://example.invalid', {
    method: 'POST', headers, body: JSON.stringify(body),
  }))
  return { code: response.status, data: await response.json() }
}
assert.equal((await call({ action: 'search', query: 'abc' }, '')).code, 401)
validUser = false
assert.equal((await call({ action: 'status' })).code, 401)
validUser = true
assert.deepEqual((await call({ action: 'status' })).data, { configured: true, canSeed: true })
const search = await call({ action: 'search', query: 'тест' })
assert.equal(search.code, 200)
assert.equal(search.data.items.length, 2)
assert.equal(search.data.items[0].id, canonical.id)
assert.equal(search.data.items[1].id, 'tmdb:movie:43')
const resolve = await call({ action: 'resolve', key: 'tmdb:movie:42' })
assert.equal(resolve.code, 200)
assert.equal(resolve.data.item.id, canonical.id)
assert.equal(merged[0].creator, 'Режиссёр')
assert.equal(merged[0].runtime, 100)
assert.equal(merged[0].poster, 'https://image.tmdb.org/t/p/w500/poster.jpg')
userId = 'someone-else'
assert.equal((await call({ action: 'seed', page: 1 })).code, 403)
userId = 'owner'
assert.equal((await call({ action: 'seed', page: 16 })).code, 400)
assert.equal((await call({ action: 'seed', page: 1 })).data.processed, 2)
assert.equal(new Set(merged.map(c => c.catalog_key)).size, 2)
rateAllowed = false
assert.equal((await call({ action: 'search', query: 'тест' })).code, 429)
assert.equal((await call({ action: 'resolve', key: 'tmdb:movie:42' })).code, 429)
console.log('PASS: session validation, TMDB search, canonical ID, metadata, seed authorization, deduplication, rate limit')
