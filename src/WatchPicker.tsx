import { useEffect, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'
import { ArrowLeft, ArrowRight, Bookmark, Check, ChevronLeft, ExternalLink, Film, RotateCcw, Shuffle, Sparkles, X } from 'lucide-react'
import { Poster } from './components'
import { fetchTonightRecommendations } from './db'
import type { Entry, Media, TonightCandidate, TonightRequest, TonightSource } from './types'
import { statusForMedia } from './types'

type Stage = 'swipe' | 'candidates' | 'rolling' | 'result'
type Decision = { id: string; keep: boolean }
export type PickerItem = { id: string; media: Media; source: 'planned' | 'recommended'; reason?: string }
export type PickerState = {
  deck: PickerItem[]
  decisions: Decision[]
  stage: Stage
  winnerId: string | null
}
type Action =
  | { type: 'vote'; id: string; keep: boolean }
  | { type: 'undo' }
  | { type: 'candidates' }
  | { type: 'continue' }
  | { type: 'remove'; id: string }
  | { type: 'spin'; random: number }
  | { type: 'reveal' }

const GENRES: Record<number, string> = {
  28: 'Боевик', 12: 'Приключения', 16: 'Мультфильм', 35: 'Комедия', 80: 'Криминал',
  99: 'Документальный', 18: 'Драма', 10751: 'Семейный', 14: 'Фэнтези', 36: 'История',
  27: 'Ужасы', 10402: 'Музыка', 9648: 'Детектив', 10749: 'Мелодрама', 878: 'Фантастика',
  53: 'Триллер', 10752: 'Военный', 37: 'Вестерн',
}
const GENRE_IDS = Object.keys(GENRES).map(Number)
const SOURCE_NAMES: TonightSource[] = ['preferred', 'adjacent', 'explore', 'era', 'related', 'crew', 'cast']
const MIN_VOTES = 200
const MIN_RATING = 6.5

function normalized(value: string) {
  return value.trim().toLocaleLowerCase('ru').replace(/ё/g, 'е').replace(/\s+/g, ' ')
}

function movieIdentity(media: Media) {
  return media.year ? media.type + ':' + media.year + ':' + normalized(media.title) : ''
}

function getGenres(media: Media): number[] {
  const ids = new Set<number>()
  for (const raw of media.genres) {
    const name = normalized(raw)
    const aliases: Record<string, number[]> = {
      'боевик и приключения': [28, 12], 'фантастика и фэнтези': [878, 14],
      'война и политика': [10752], 'детский': [10751], 'мультфильмы': [16],
      'научная фантастика': [878], 'фантастика и приключения': [878, 12],
    }
    const match = GENRE_IDS.find(id => normalized(GENRES[id]) === name)
    if (match) ids.add(match)
    else (aliases[name] ?? []).forEach(id => ids.add(id))
  }
  return [...ids]
}

type Preference = { sum: number; count: number }
export type TasteProfile = {
  genres: Map<number, Preference>
  decades: Map<number, Preference>
  creators: Map<string, Preference>
  liked: Entry[]
  watched: number
}
function addPreference<K>(map: Map<K, Preference>, key: K, value: number, weight: number) {
  const stat = map.get(key) ?? { sum: 0, count: 0 }
  map.set(key, { sum: stat.sum + value * weight, count: stat.count + weight })
}
function affinity(stat: Preference | undefined) {
  return stat ? stat.sum / (stat.count + 2.5) : 0
}

export function buildTasteProfile(entries: readonly Entry[]): TasteProfile {
  const profile: TasteProfile = { genres: new Map(), decades: new Map(), creators: new Map(), liked: [], watched: 0 }
  const watched = [...new Map(entries.filter(entry => entry.status === 'watched')
    .map(entry => [entry.media.catalog_key, entry])).values()]
  profile.watched = watched.length
  const rated = watched.filter(e => typeof e.rating === 'number' && Number.isFinite(e.rating) && e.rating >= 1 && e.rating <= 10)
  const mean = rated.length ? rated.reduce((n, e) => n + e.rating!, 0) / rated.length : 6.5
  const baseline = Math.max(5.5, Math.min(7.5, mean))
  for (const entry of watched) {
    const rating = entry.rating
    // A low score is a negative signal even for a frequent genre.
    let value = rating !== null && Number.isFinite(rating)
      ? Math.max(-1.6, Math.min(1.6, (rating - baseline) / 2.2)) : 0.06
    if (rating !== null && rating <= 5) value = Math.min(value, -.55 - (5 - rating) * .14)
    if (entry.favorite) value += 1.15
    const weight = entry.media.type === 'movie' ? 1 : .55
    const genres = getGenres(entry.media)
    for (const id of genres) addPreference(profile.genres, id, value, weight / Math.sqrt(genres.length))
    if (entry.media.year && entry.media.year >= 1900)
      addPreference(profile.decades, Math.floor(entry.media.year / 10) * 10, value, weight)
    if (entry.media.type === 'movie') {
      for (const name of entry.media.creator.split(',').map(normalized).filter(Boolean))
        addPreference(profile.creators, name, value, 1)
      if (entry.favorite || (rating !== null && rating >= Math.max(7, baseline))) profile.liked.push(entry)
    }
  }
  return profile
}

export function makeTonightRequest(profile: TasteProfile, rotation: number): TonightRequest {
  const ranked = GENRE_IDS.map(id => ({ id, score: affinity(profile.genres.get(id)) }))
    .sort((a,b) => b.score - a.score || a.id - b.id)
  const preferred = ranked.filter(x => x.score > .025).slice(0, 4).map(x => x.id)
  const avoid = ranked.filter(x => x.score < -.25 && (profile.genres.get(x.id)?.count ?? 0) >= 1.5)
    .slice(-4).map(x => x.id)
  const adjacent = ranked.filter(x => !preferred.includes(x.id) && !avoid.includes(x.id) && x.score >= -.10)
    // Prefer a genre actually watched over a completely unknown one.
    .sort((a,b) => b.score - a.score || (profile.genres.get(b.id)?.count ?? 0) - (profile.genres.get(a.id)?.count ?? 0) ||
      ((GENRE_IDS.indexOf(a.id) + rotation) % GENRE_IDS.length) - ((GENRE_IDS.indexOf(b.id) + rotation) % GENRE_IDS.length))
    .slice(0, 3).map(x => x.id)
  const decade = [...profile.decades].sort((a,b) => affinity(b[1]) - affinity(a[1]))
    .find(([year, stat]) => year <= new Date().getFullYear() && affinity(stat) > .06)?.[0] ?? null
  const rankedSeeds = [...profile.liked].sort((a,b) =>
    Number(b.favorite) - Number(a.favorite) || (b.rating ?? 0) - (a.rating ?? 0) ||
    Number(b.media.catalog_key.startsWith('tmdb:movie:')) - Number(a.media.catalog_key.startsWith('tmdb:movie:')) ||
    (b.updated_at ?? '').localeCompare(a.updated_at ?? '')).slice(0, 16)
  const first = rankedSeeds[rotation % Math.min(4, rankedSeeds.length || 1)]
  const rest = rankedSeeds.filter(e => e !== first).sort((a,b) => {
    const overlap = (entry: Entry) => getGenres(entry.media).filter(g => first && getGenres(first.media).includes(g)).length
    return overlap(a) - overlap(b)
  })
  const second = rest[rotation % Math.min(4, rest.length || 1)]
  return { keys: [first, second].filter(Boolean).map(e => e.media.catalog_key), preferred, adjacent, avoid, decade, rotation }
}

function isRecommendation(value: unknown): value is TonightCandidate {
  if (!value || typeof value !== 'object') return false
  const m = value as Partial<TonightCandidate>
  return m.type === 'movie' && typeof m.id === 'string' && typeof m.catalog_key === 'string' &&
    /^tmdb:movie:[1-9][0-9]{0,11}$/.test(m.catalog_key) && typeof m.title === 'string' && !!m.title.trim() &&
    (m.year === null || (typeof m.year === 'number' && Number.isInteger(m.year))) &&
    typeof m.poster === 'string' && /^https:\/\/image\.tmdb\.org\/t\/p\/w500\/[\w.-]+$/.test(m.poster) &&
    Array.isArray(m.genres) && m.genres.every(g => typeof g === 'string') &&
    (m.runtime === null || typeof m.runtime === 'number') && typeof m.overview === 'string' && !!m.overview.trim() &&
    typeof m.creator === 'string' && typeof m.original_title === 'string' &&
    typeof m.vote_count === 'number' && Number.isInteger(m.vote_count) && m.vote_count > MIN_VOTES &&
    typeof m.vote_average === 'number' && Number.isFinite(m.vote_average) && m.vote_average >= MIN_RATING && m.vote_average <= 10 &&
    Array.isArray(m.sources) && m.sources.every(source => SOURCE_NAMES.includes(source)) &&
    (m.credit_name === undefined || typeof m.credit_name === 'string')
}

export function eligibleRecommendations(entries: readonly Entry[], items: readonly unknown[]): TonightCandidate[] {
  const keys = new Set(entries.map(entry => entry.media.catalog_key))
  const ids = new Set(entries.map(entry => entry.media.id))
  const titles = new Set(entries.map(entry => movieIdentity(entry.media)).filter(Boolean))
  const selected: TonightCandidate[] = []
  for (const media of items) {
    if (!isRecommendation(media)) continue
    const title = movieIdentity(media)
    if (keys.has(media.catalog_key) || ids.has(media.id) || (title && titles.has(title))) continue
    keys.add(media.catalog_key); ids.add(media.id)
    if (title) titles.add(title)
    selected.push(media)
  }
  return selected
}

// Discover results don't expose collection IDs. This intentionally conservative
// heuristic limits obvious named sequel families without treating all similar
// titles as the same franchise.
function franchiseKey(media: TonightCandidate) {
  const title = normalized(media.original_title || media.title)
  return title.split(/[:：]/)[0].replace(/\s+(?:part\s+|часть\s+|chapter\s+)?(?:[2-9]|[1-9][0-9]|ii|iii|iv|vi|vii|viii|ix|x)$/i, '').trim()
}

export function selectRecommendations(entries: readonly Entry[], items: readonly unknown[], profile = buildTasteProfile(entries)): TonightCandidate[] {
  const pool = eligibleRecommendations(entries, items).map(media => {
    const genres = getGenres(media)
    const preferences = genres.map(id => affinity(profile.genres.get(id)))
    const best = Math.max(0, ...preferences)
    const average = preferences.length ? preferences.reduce((a,b) => a+b, 0) / preferences.length : 0
    const dislike = Math.min(0, ...preferences)
    const era = media.year ? affinity(profile.decades.get(Math.floor(media.year / 10) * 10)) : 0
    const crew = media.credit_name && media.sources.includes('crew')
      ? Math.max(0, affinity(profile.creators.get(normalized(media.credit_name)))) : 0
    const related = media.sources.includes('related') ? .14 : 0
    const participant = media.sources.includes('crew') || media.sources.includes('cast') ? .08 : 0
    const quality = (media.vote_average - MIN_RATING) / (10 - MIN_RATING) * .32 +
      Math.min(1, Math.log10(media.vote_count / 201) / 3) * .07
    const taste = best*.55 + average*.45 + dislike*.24 + era*.15 + crew*.14 + related + participant
    return { media, genres, best, average, dislike, quality, taste, score: taste + quality, franchise: franchiseKey(media) }
  })
  const used = new Set<string>()
  const genreCounts = new Map<number, number>()
  const franchiseCounts = new Map<string, number>()
  const selected: TonightCandidate[] = []
  const choose = (category: 'match' | 'adjacent' | 'explore') => {
    const available = pool.filter(x => !used.has(x.media.catalog_key) &&
      (franchiseCounts.get(x.franchise) ?? 0) < 2)
    if (!available.length) return
    const novelty = (x: typeof pool[number]) => x.genres.length
      ? x.genres.reduce((n,g) => n + 1/(1+(genreCounts.get(g) ?? 0)), 0) / x.genres.length : 0
    // Discovery is an exploration of a new direction, not a recommendation
    // of a genre which the member repeatedly disliked.
    const shortlist = available.filter(x => x.dislike >= -.35 || (x.best >= .35 && x.average > 0))
    if (!shortlist.length) return
    const unfamiliar = shortlist.filter(x => x.best < .12 && x.dislike >= -.18)
    const options = category === 'explore' && unfamiliar.length ? unfamiliar : shortlist
    const rank = (x: typeof pool[number]) => category === 'match'
      ? x.score + novelty(x)*.10
      : category === 'adjacent'
        ? x.score*.65 + novelty(x)*.38 + (x.media.sources.includes('adjacent') ? .13 : 0)
        : x.quality + novelty(x)*.40 + x.average*.16 + (x.media.sources.includes('explore') ? .12 : 0)
    const choice = [...options].sort((a,b) => rank(b) - rank(a) || b.media.vote_average - a.media.vote_average ||
      a.media.catalog_key.localeCompare(b.media.catalog_key))[0]
    if (!choice) return
    used.add(choice.media.catalog_key)
    franchiseCounts.set(choice.franchise, (franchiseCounts.get(choice.franchise) ?? 0) + 1)
    choice.genres.forEach(g => genreCounts.set(g, (genreCounts.get(g) ?? 0) + 1))
    const bestGenre = [...choice.genres].sort((a,b) => affinity(profile.genres.get(b)) - affinity(profile.genres.get(a)))[0]
    let reason = 'Подборка по рейтингу TMDB'
    if (category === 'explore' && choice.best < .12 && choice.dislike >= -.18) reason = 'Новое направление' + (bestGenre ? ': ' + GENRES[bestGenre].toLocaleLowerCase('ru') : '')
    else if (choice.best > .07 && bestGenre) reason = 'По твоим оценкам жанра «' + GENRES[bestGenre] + '»'
    else if (choice.media.credit_name && choice.media.sources.includes('crew')) reason = 'Из команды понравившегося фильма: ' + choice.media.credit_name
    else if (choice.media.credit_name && choice.media.sources.includes('cast')) reason = 'Знакомый актёр: ' + choice.media.credit_name
    else if (choice.media.sources.includes('related')) reason = 'Похож на высоко оценённый фильм'
    else if (choice.media.sources.includes('era')) reason = 'По периоду твоих просмотров'
    selected.push({ ...choice.media, reason, category })
  }
  for (let i=0; i<6; i++) choose('match')
  for (let i=0; i<3; i++) choose('adjacent')
  choose('explore')
  return selected
}

// Planned works and up to ten unseen recommendations are mixed in one deck.
// Never change personal entries or write recommendation cards into the catalog.
export function watchDeck(entries: readonly Entry[], recommendations: readonly Media[] = [], random = Math.random): PickerItem[] {
  const keys = new Set<string>()
  const ids = new Set<string>()
  const deck: PickerItem[] = []
  for (const entry of entries) {
    if (statusForMedia(entry.media.type, entry.status) !== 'planned') continue
    const key = entry.media.catalog_key
    if (keys.has(key) || ids.has(entry.media.id)) continue
    keys.add(key)
    ids.add(entry.media.id)
    deck.push({ id: entry.id, media: entry.media, source: 'planned' })
  }
  for (const media of eligibleRecommendations(entries, recommendations).slice(0, 10)) {
    deck.push({ id: 'recommended:' + media.catalog_key, media, source: 'recommended', reason: media.reason })
  }
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    ;[deck[i], deck[j]] = [deck[j], deck[i]]
  }
  return deck
}

export function createPicker(entries: readonly Entry[], recommendations: readonly Media[] = [], random = Math.random): PickerState {
  return { deck: watchDeck(entries, recommendations, random), decisions: [], stage: 'swipe', winnerId: null }
}

// Restore the current tab's progress without retaining any personal film data.
// A changed watchlist starts a fresh session instead of offering obsolete films.
export function pickerSnapshot(state: PickerState) {
  return {
    deck: state.deck.map(entry => entry.id), decisions: state.decisions,
    stage: state.stage, winnerId: state.winnerId,
  }
}

export function restorePicker(entries: readonly Entry[], snapshot: unknown, recommendations: readonly Media[] = [], random = Math.random): PickerState {
  const fresh = createPicker(entries, recommendations, random)
  if (!snapshot || typeof snapshot !== 'object') return fresh
  const saved = snapshot as Partial<ReturnType<typeof pickerSnapshot>>
  if (!Array.isArray(saved.deck) || !Array.isArray(saved.decisions) ||
      saved.deck.length !== fresh.deck.length || new Set(saved.deck).size !== fresh.deck.length) return fresh
  const byId = new Map(fresh.deck.map(entry => [entry.id, entry]))
  if (saved.deck.some(id => !byId.has(id)) || saved.decisions.length > saved.deck.length ||
      saved.decisions.some((decision, i) => !decision || decision.id !== saved.deck![i] || typeof decision.keep !== 'boolean')) return fresh
  const stage = saved.stage
  if (stage !== 'swipe' && stage !== 'candidates' && stage !== 'rolling' && stage !== 'result') return fresh
  if (stage === 'swipe' && saved.decisions.length >= saved.deck.length && saved.deck.length > 0) return fresh
  if ((stage === 'rolling' || stage === 'result') &&
      !saved.decisions.some(decision => decision.id === saved.winnerId && decision.keep)) return fresh
  return {
    deck: saved.deck.map(id => byId.get(id)!),
    decisions: saved.decisions.map(decision => ({ id: decision.id, keep: decision.keep })),
    stage: stage === 'rolling' ? 'result' : stage,
    winnerId: stage === 'rolling' || stage === 'result' ? saved.winnerId! : null,
  }
}

function storageKey(ownerId: string) { return 'mnemovel-tonight-v3:' + ownerId }
function loadPicker(entries: readonly Entry[], ownerId: string, recommendations: Media[]) {
  try {
    return restorePicker(entries, JSON.parse(sessionStorage.getItem(storageKey(ownerId)) ?? 'null'), recommendations)
  } catch {
    return createPicker(entries, recommendations)
  }
}

export function pickedEntries(state: PickerState): PickerItem[] {
  const ids = new Set(state.decisions.filter(decision => decision.keep).map(decision => decision.id))
  return state.deck.filter(entry => ids.has(entry.id))
}

// Pure transitions guard against stale pointer/keyboard events and duplicate votes.
export function transitionPicker(state: PickerState, action: Action): PickerState {
  switch (action.type) {
    case 'vote': {
      const current = state.deck[state.decisions.length]
      if (state.stage !== 'swipe' || !current || current.id !== action.id) return state
      const decisions = [...state.decisions, { id: action.id, keep: action.keep }]
      return { ...state, decisions, stage: decisions.length === state.deck.length ? 'candidates' : 'swipe' }
    }
    case 'undo':
      if ((state.stage !== 'swipe' && state.stage !== 'candidates') || !state.decisions.length) return state
      return { ...state, decisions: state.decisions.slice(0, -1), stage: 'swipe', winnerId: null }
    case 'candidates':
      if (state.stage !== 'swipe' && state.stage !== 'result') return state
      return { ...state, stage: 'candidates', winnerId: null }
    case 'continue':
      if (state.stage !== 'candidates' || state.decisions.length >= state.deck.length) return state
      return { ...state, stage: 'swipe' }
    case 'remove':
      if (state.stage !== 'candidates') return state
      return { ...state, decisions: state.decisions.map(decision =>
        decision.id === action.id ? { ...decision, keep: false } : decision) }
    case 'spin': {
      if (state.stage !== 'candidates' && state.stage !== 'result') return state
      const candidates = pickedEntries(state)
      const pool = state.stage === 'result' ? candidates.filter(entry => entry.id !== state.winnerId) : candidates
      if (!pool.length || !Number.isFinite(action.random) || action.random < 0 || action.random >= 1) return state
      const winner = pool[Math.floor(action.random * pool.length)]
      return { ...state, stage: 'rolling', winnerId: winner.id }
    }
    case 'reveal':
      return state.stage === 'rolling' && state.winnerId ? { ...state, stage: 'result' } : state
  }
}

export function swipeChoice(dx: number, dy: number, width: number): boolean | null {
  const threshold = Math.max(48, Math.min(88, width * .23))
  if (Math.abs(dx) < threshold || Math.abs(dx) < Math.abs(dy) * 1.2) return null
  return dx > 0
}

function mediaMeta(entry: PickerItem) {
  return [entry.media.year || '—', entry.media.type === 'movie' ? 'Фильм' : 'Сериал',
    entry.media.runtime ? entry.media.runtime + ' мин.' : null].filter(Boolean).join(' · ')
}

function SwipeCard({ entry, onVote }: { entry: PickerItem; onVote: (id: string, keep: boolean) => void }) {
  const gesture = useRef<{ pointerId: number; x: number; y: number; width: number } | null>(null)
  const [offset, setOffset] = useState(0)
  const [dragging, setDragging] = useState(false)

  function reset() {
    gesture.current = null
    setOffset(0)
    setDragging(false)
  }
  function start(event: ReactPointerEvent<HTMLElement>) {
    if (!event.isPrimary || event.button !== 0 || gesture.current) return
    gesture.current = {
      pointerId: event.pointerId, x: event.clientX, y: event.clientY,
      width: event.currentTarget.clientWidth,
    }
    event.currentTarget.setPointerCapture(event.pointerId)
    setDragging(true)
  }
  function move(event: ReactPointerEvent<HTMLElement>) {
    const start = gesture.current
    if (!start || start.pointerId !== event.pointerId) return
    const dx = event.clientX - start.x
    const dy = event.clientY - start.y
    // Let a vertical touch gesture scroll the page instead of casting a vote.
    if (Math.abs(dy) > 14 && Math.abs(dy) > Math.abs(dx) * 1.3) {
      reset()
      return
    }
    setOffset(Math.max(-start.width, Math.min(start.width, dx)))
  }
  function finish(event: ReactPointerEvent<HTMLElement>) {
    const start = gesture.current
    if (!start || start.pointerId !== event.pointerId) return
    const choice = swipeChoice(event.clientX - start.x, event.clientY - start.y, start.width)
    reset()
    if (choice !== null) onVote(entry.id, choice)
  }
  return (
    <div className="watch-card-stage">
      <article
        className={'watch-swipe-card' + (dragging ? ' is-dragging' : '')}
        style={{ transform: `translateX(${offset}px) rotate(${Math.max(-12, Math.min(12, offset / 18))}deg)` }}
        onPointerDown={start} onPointerMove={move} onPointerUp={finish}
        onPointerCancel={reset} onLostPointerCapture={reset} onDragStart={event => event.preventDefault()}>
        <div className="watch-poster-wrap">
          <Poster media={entry.media} />
          {Math.abs(offset) > 24 && <span className={'watch-swipe-label ' + (offset > 0 ? 'keep' : 'skip')}>
            {offset > 0 ? <><Check size={18} /> Отобрать</> : <><X size={18} /> Пропустить</>}
          </span>}
        </div>
        <div className="watch-card-caption" aria-live="polite">
          {entry.source === 'recommended' && <span className="watch-recommendation"><Sparkles size={13} /> Рекомендация</span>}
          <h2>{entry.media.title}</h2>
          <p>{mediaMeta(entry)}</p>
          {entry.media.genres.length > 0 && <p>{entry.media.genres.join(' · ')}</p>}
          {entry.source === 'recommended' && isRecommendation(entry.media) &&
            <p>TMDB {entry.media.vote_average.toFixed(1).replace('.', ',')} · оценок: {entry.media.vote_count.toLocaleString('ru-RU')}</p>}
          {entry.reason && <p className="watch-recommendation">{entry.reason}</p>}
        </div>
      </article>
    </div>
  )
}

type WatchPickerProps = {
  ownerId: string
  entries: Entry[]
  authenticated?: boolean
  onOpenEntry: (entry: Entry) => void
  onWatchlist: () => void
  keyboardEnabled?: boolean
}
type RecommendationLoad = { status: 'loading' | 'ready' | 'error' | 'skipped'; items: TonightCandidate[] }
const pendingRecommendations = new Map<string, Promise<TonightCandidate[]>>()

function recommendationCacheKey(ownerId: string) { return 'mnemovel-tonight-recs-v2:' + ownerId }

function loadRecommendations(ownerId: string, signature: string, entries: Entry[], enabled: boolean): RecommendationLoad {
  if (!enabled) return { status: 'ready', items: [] }
  try {
    const cached = JSON.parse(sessionStorage.getItem(recommendationCacheKey(ownerId)) ?? 'null')
    if (cached?.signature === signature && Array.isArray(cached.items) && (cached.skipped || cached.items.length)) {
      const items = eligibleRecommendations(entries, cached.items).slice(0, 10)
      if (cached.skipped === true || items.length) return { status: cached.skipped === true ? 'skipped' : 'ready', items }
    }
  } catch { /* Optional tab storage. */ }
  return { status: 'loading', items: [] }
}

export function WatchPicker(props: WatchPickerProps) {
  // Remount the selection if the underlying library changes; a stale selection
  // must not offer a just-watched movie as a new recommendation.
  const signature = JSON.stringify(props.entries.map(entry =>
    [entry.id, entry.media.id, entry.media.catalog_key, entry.status, entry.rating, entry.favorite, entry.media.genres, entry.media.year, entry.media.creator])
    .sort((a, b) => String(a[0]).localeCompare(String(b[0]))))
  return <RecommendationSession key={props.ownerId + ':' + signature} {...props} signature={signature} />
}

function RecommendationSession(props: WatchPickerProps & { signature: string }) {
  const { ownerId, entries, authenticated, signature } = props
  const [profile] = useState(() => buildTasteProfile(entries))
  const [rotation, setRotation] = useState(() => Math.floor(Math.random() * 24))
  const enabled = Boolean(authenticated && profile.watched)
  const [load, setLoad] = useState<RecommendationLoad>(() => loadRecommendations(ownerId, signature, entries, enabled))
  function refresh() {
    try {
      sessionStorage.removeItem(recommendationCacheKey(ownerId))
      sessionStorage.removeItem(storageKey(ownerId))
    } catch { /* Optional tab storage. */ }
    setRotation(value => (value + 1) % 24)
    setLoad({ status: 'loading', items: [] })
  }
  useEffect(() => {
    if (!enabled || load.status !== 'loading') return
    let cancelled = false
    const requestProfile = makeTonightRequest(profile, rotation)
    const pendingKey = ownerId + ':' + JSON.stringify(requestProfile)
    let request = pendingRecommendations.get(pendingKey)
    if (!request) {
      request = fetchTonightRecommendations(requestProfile).finally(() => pendingRecommendations.delete(pendingKey))
      pendingRecommendations.set(pendingKey, request)
    }
    request.then(items => {
      if (cancelled) return
      const selected = selectRecommendations(entries, items, profile)
      if (selected.length) {
        try {
          sessionStorage.setItem(recommendationCacheKey(ownerId), JSON.stringify({ signature, items: selected }))
        } catch { /* Not required for selection. */ }
      }
      setLoad({ status: 'ready', items: selected })
    }).catch(() => { if (!cancelled) setLoad({ status: 'error', items: [] }) })
    return () => { cancelled = true }
  }, [load.status, ownerId, signature, rotation, enabled])
  if (load.status === 'loading') return <section className="watch-picker-page">
    <div className="page-heading watch-picker-heading"><div><h1>Фильм на вечер</h1>
      <p>Подбираем до 10 фильмов по твоим просмотрам.</p></div></div>
    <div className="panel watch-empty" role="status"><Sparkles size={34} aria-hidden="true" />
      <h3>Ищем похожие фильмы…</h3>
      <button type="button" className="secondary" onClick={() => {
        try {
          sessionStorage.setItem(recommendationCacheKey(ownerId), JSON.stringify({ signature, items: [], skipped: true }))
        } catch { /* Optional tab storage. */ }
        setLoad({ status: 'skipped', items: [] })
      }}>
        Продолжить без рекомендаций <ArrowRight size={16} />
      </button>
    </div>
  </section>
  return <WatchPickerBoard {...props} recommendations={load.items} recommendationNotice={
    load.status === 'error' ? 'Рекомендации временно недоступны. Можно выбирать из своих планов.' :
    load.status === 'skipped' ? 'Выбор только из твоих планов.' :
    authenticated && !profile.watched ? 'Рекомендации появятся после добавления просмотренных фильмов.' :
    enabled && !load.items.length ? 'Нет новых фильмов по твоему вкусу с более чем 200 оценками и рейтингом от 6,5 на TMDB.' : ''
  } onRetry={enabled && (load.status !== 'ready' || !load.items.length) ? refresh : undefined}
    onRefresh={enabled ? refresh : undefined} />
}

function WatchPickerBoard({ ownerId, entries, onOpenEntry, onWatchlist, keyboardEnabled = true,
  recommendations, recommendationNotice, onRetry, onRefresh }: WatchPickerProps & {
  recommendations: Media[]
  recommendationNotice: string
  onRetry?: () => void
  onRefresh?: () => void
}) {
  const [state, setState] = useState(() => loadPicker(entries, ownerId, recommendations))
  const current = state.deck[state.decisions.length]
  const candidates = pickedEntries(state)
  const winner = state.deck.find(entry => entry.id === state.winnerId)
  const remaining = state.deck.length - state.decisions.length
  const dispatch = (action: Action) => setState(previous => transitionPicker(previous, action))
  const vote = (id: string, keep: boolean) => dispatch({ type: 'vote', id, keep })
  const restart = () => { if (onRefresh) onRefresh(); else setState(createPicker(entries, recommendations)) }

  useEffect(() => {
    try { sessionStorage.setItem(storageKey(ownerId), JSON.stringify(pickerSnapshot(state))) }
    catch { /* The picker works in memory if browser storage is unavailable. */ }
  }, [state, ownerId])

  useEffect(() => {
    if (state.stage !== 'swipe' || !current || !keyboardEnabled) return
    const listener = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat || event.altKey || event.ctrlKey || event.metaKey ||
          (event.target instanceof HTMLElement && event.target.closest('input, textarea, select, [contenteditable="true"]')) ||
          document.querySelector('[aria-modal="true"]')) return
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        event.preventDefault()
        vote(current.id, event.key === 'ArrowRight')
      }
    }
    window.addEventListener('keydown', listener)
    return () => window.removeEventListener('keydown', listener)
  }, [state.stage, current?.id, keyboardEnabled])

  useEffect(() => {
    if (state.stage !== 'rolling') return
    const reduced = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const timer = window.setTimeout(() => dispatch({ type: 'reveal' }), reduced ? 0 : 850)
    return () => window.clearTimeout(timer)
  }, [state.stage, state.winnerId])

  return (
    <section className="watch-picker-page">
      <div className="page-heading watch-picker-heading">
        <div><h1>Фильм на вечер</h1><p>Выбери кандидатов из своих планов и рекомендаций.</p></div>
        {state.deck.length > 0 && state.stage !== 'rolling' && <button type="button" className="secondary watch-restart"
          onClick={restart}><RotateCcw size={16} /> {onRefresh ? 'Новая подборка' : 'Начать заново'}</button>}
      </div>

      {recommendationNotice && <div className="watch-recommendation-notice" role="status">
        <span>{recommendationNotice}</span>
        {onRetry && <button type="button" className="text-button" onClick={onRetry}>Загрузить рекомендации</button>}
      </div>}
      {!state.deck.length ? (
        <div className="panel watch-empty">
          <Bookmark size={36} aria-hidden="true" />
          <h3>Пока нечего выбирать</h3>
          <p className="muted">Добавь фильмы или сериалы в планы и возвращайся к выбору.</p>
          <button type="button" className="secondary" onClick={onWatchlist}>Хочу посмотреть <ArrowRight size={17} /></button>
        </div>
      ) : state.stage === 'swipe' && current ? (
        <div className="watch-swipe-view">
          <div className="watch-progress">
            <p className="watch-source-count">Хочу посмотреть: {state.deck.filter(item => item.source === 'planned').length}
              {' · '}Рекомендации: {state.deck.filter(item => item.source === 'recommended').length}</p>
            <div className="watch-progress-top">
              <span>{state.decisions.length + 1} из {state.deck.length}</span>
              <button type="button" className="text-button watch-count" onClick={() => dispatch({ type: 'candidates' })}>
                Отобрано: {candidates.length} <ArrowRight size={15} />
              </button>
            </div>
            <progress max={state.deck.length} value={state.decisions.length} aria-label="Прогресс отбора" />
          </div>
          <SwipeCard key={current.id} entry={current} onVote={vote} />
          <div className="watch-vote-actions">
            <button type="button" className="watch-vote skip" onClick={() => vote(current.id, false)}>
              <span><X size={30} /></span>Пропустить
            </button>
            <button type="button" className="watch-vote keep" onClick={() => vote(current.id, true)}>
              <span><Check size={30} /></span>Отобрать
            </button>
          </div>
          <p className="watch-gesture-hint"><span className="watch-touch-hint">Свайп влево или вправо</span>
            <span className="watch-keyboard-hint">Перетащи карточку или используй ← и →</span></p>
          <div className="watch-swipe-footer">
            <button type="button" className="text-button" disabled={!state.decisions.length}
              onClick={() => dispatch({ type: 'undo' })}><RotateCcw size={16} /> Назад</button>
            <button type="button" className="secondary" onClick={() => dispatch({ type: 'candidates' })}>
              Кандидаты ({candidates.length}) <ArrowRight size={16} />
            </button>
          </div>
        </div>
      ) : state.stage === 'candidates' ? (
        <section className="watch-candidates">
          <div className="watch-candidate-heading">
            <div><h2>Кандидаты на вечер</h2><p className="muted small">Отобрано: {candidates.length} · Осталось: {remaining}</p></div>
            {remaining > 0 && <button type="button" className="secondary" onClick={() => dispatch({ type: 'continue' })}>
              <ChevronLeft size={17} /> Продолжить отбор</button>}
          </div>
          {candidates.length > 0 ? (
            <div className="watch-candidate-grid">
              {candidates.map(entry => <article key={entry.id} className="watch-candidate">
                <Poster media={entry.media} />
                <div className="watch-candidate-caption">
                  <div><strong>{entry.media.title}</strong><small>{entry.media.year || '—'}
                    {entry.source === 'recommended' && ' · Рекомендация'}</small></div>
                  <button type="button" className="icon-button" aria-label={'Убрать из кандидатов: ' + entry.media.title}
                    title="Убрать из кандидатов" onClick={() => dispatch({ type: 'remove', id: entry.id })}><X size={18} /></button>
                </div>
              </article>)}
            </div>
          ) : <div className="panel watch-empty">
            <Film size={34} aria-hidden="true" /><h3>Нет кандидатов</h3>
            <p className="muted">{remaining ? 'Продолжи отбор и добавь понравившиеся фильмы.' : 'Можно начать отбор заново.'}</p>
            {!remaining && <button type="button" className="secondary" onClick={restart}>Начать заново</button>}
          </div>}
          <div className="watch-candidate-actions">
            {state.decisions.length > 0 && <button type="button" className="text-button"
              onClick={() => dispatch({ type: 'undo' })}><RotateCcw size={16} /> Вернуть последний фильм</button>}
            <button type="button" className="primary" disabled={!candidates.length}
              onClick={() => dispatch({ type: 'spin', random: Math.random() })}><Shuffle size={19} /> Запустить рандомайзер</button>
          </div>
        </section>
      ) : state.stage === 'rolling' ? (
        <section className="panel watch-rolling" role="status">
          <Shuffle size={44} className="watch-rolling-icon" aria-hidden="true" />
          <h2>Выбираем фильм…</h2>
          <p className="muted">{candidates.length} в списке кандидатов</p>
        </section>
      ) : state.stage === 'result' && winner ? (
        <section className="watch-result">
          <h2>Сегодня смотрим</h2>
          <div className="watch-result-card">
            <Poster media={winner.media} />
            {winner.source === 'recommended' && <span className="watch-recommendation"><Sparkles size={14} /> Рекомендация</span>}
            <h2>{winner.media.title}</h2>
            <p className="muted">{mediaMeta(winner)}</p>
            {winner.media.genres.length > 0 && <p className="muted">{winner.media.genres.join(' · ')}</p>}
            {winner.source === 'recommended' && isRecommendation(winner.media) &&
              <p className="muted">TMDB {winner.media.vote_average.toFixed(1).replace('.', ',')} · оценок: {winner.media.vote_count.toLocaleString('ru-RU')}</p>}
            {winner.reason && <p className="watch-recommendation">{winner.reason}</p>}
          </div>
          {winner.source === 'recommended' && winner.media.overview && <p className="watch-winner-overview">{winner.media.overview}</p>}
          <div className="watch-result-actions">
            <button type="button" className="secondary" disabled={candidates.length < 2}
              onClick={() => dispatch({ type: 'spin', random: Math.random() })}><Shuffle size={18} /> Перевыбрать</button>
            {winner.source === 'planned' ? <button type="button" className="primary"
              disabled={!entries.some(entry => entry.id === winner.id)}
              onClick={() => { const live = entries.find(entry => entry.id === winner.id); if (live) onOpenEntry(live) }}>
              Карточка фильма <ArrowRight size={16} /></button>
              : <a className="primary" href={'https://www.themoviedb.org/movie/' + winner.media.catalog_key.split(':')[2] + '?language=ru-RU'}
                  target="_blank" rel="noopener noreferrer">Карточка TMDB <ExternalLink size={16} /></a>}
          </div>
          <button type="button" className="text-button" onClick={() => dispatch({ type: 'candidates' })}>
            <ArrowLeft size={16} /> К списку кандидатов
          </button>
        </section>
      ) : null}
    </section>
  )
}
