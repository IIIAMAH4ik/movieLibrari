import { useEffect, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'
import { ArrowLeft, ArrowRight, Bookmark, Check, ChevronLeft, ExternalLink, Film, RotateCcw, Shuffle, Sparkles, X } from 'lucide-react'
import { Poster } from './components'
import { fetchTonightRecommendations } from './db'
import type { Entry, Media } from './types'
import { statusForMedia } from './types'

type Stage = 'swipe' | 'candidates' | 'rolling' | 'result'
type Decision = { id: string; keep: boolean }
export type PickerItem = { id: string; media: Media; source: 'planned' | 'recommended' }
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

function movieIdentity(media: Media) {
  return media.year ? media.type + ':' + media.year + ':' +
    media.title.trim().toLocaleLowerCase('ru').replace(/ё/g, 'е').replace(/\s+/g, ' ') : ''
}

export function recommendationSeeds(entries: readonly Entry[], random = Math.random): string[] {
  const keys = new Map<string, Entry>()
  for (const entry of entries) {
    if (entry.status === 'watched' && entry.media.type === 'movie' && !keys.has(entry.media.catalog_key)) {
      keys.set(entry.media.catalog_key, entry)
    }
  }
  const ranked = [...keys.values()].sort((a, b) => Number(b.favorite) - Number(a.favorite) ||
    (b.rating ?? 0) - (a.rating ?? 0) || b.updated_at.localeCompare(a.updated_at))
  // Choose two favorites/high ratings, plus three varied films from the best
  // remaining recent/high-rated works; never ask TMDB about more than five.
  const fixed = ranked.slice(0, 2)
  const rest = ranked.slice(2, 20)
  for (let i = rest.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    ;[rest[i], rest[j]] = [rest[j], rest[i]]
  }
  return [...fixed, ...rest.slice(0, 3)].map(entry => entry.media.catalog_key)
}

function isRecommendation(value: unknown): value is Media {
  if (!value || typeof value !== 'object') return false
  const m = value as Partial<Media>
  return m.type === 'movie' && typeof m.id === 'string' && typeof m.catalog_key === 'string' &&
    /^tmdb:movie:[1-9][0-9]{0,11}$/.test(m.catalog_key) && typeof m.title === 'string' && !!m.title.trim() &&
    (m.year === null || (typeof m.year === 'number' && Number.isInteger(m.year))) &&
    typeof m.poster === 'string' && /^https:\/\/image\.tmdb\.org\/t\/p\/w500\/[\w.-]+$/.test(m.poster) &&
    Array.isArray(m.genres) && m.genres.every(g => typeof g === 'string') &&
    (m.runtime === null || typeof m.runtime === 'number') && typeof m.overview === 'string' && typeof m.creator === 'string'
}

export function selectRecommendations(entries: readonly Entry[], items: readonly unknown[]): Media[] {
  const keys = new Set(entries.map(entry => entry.media.catalog_key))
  const ids = new Set(entries.map(entry => entry.media.id))
  const titles = new Set(entries.map(entry => movieIdentity(entry.media)).filter(Boolean))
  const selected: Media[] = []
  for (const media of items) {
    if (!isRecommendation(media)) continue
    const title = movieIdentity(media)
    if (keys.has(media.catalog_key) || ids.has(media.id) || (title && titles.has(title))) continue
    keys.add(media.catalog_key)
    ids.add(media.id)
    if (title) titles.add(title)
    selected.push(media)
    if (selected.length >= 10) break
  }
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
  for (const media of selectRecommendations(entries, recommendations)) {
    deck.push({ id: 'recommended:' + media.catalog_key, media, source: 'recommended' })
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

function storageKey(ownerId: string) { return 'mnemovel-tonight-v2:' + ownerId }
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
type RecommendationLoad = { status: 'loading' | 'ready' | 'error' | 'skipped'; items: Media[] }
const pendingRecommendations = new Map<string, Promise<Media[]>>()

function recommendationCacheKey(ownerId: string) { return 'mnemovel-tonight-recs-v1:' + ownerId }

function loadRecommendations(ownerId: string, signature: string, entries: Entry[], enabled: boolean): RecommendationLoad {
  if (!enabled) return { status: 'ready', items: [] }
  try {
    const cached = JSON.parse(sessionStorage.getItem(recommendationCacheKey(ownerId)) ?? 'null')
    if (cached?.signature === signature && Array.isArray(cached.items)) {
      return { status: cached.skipped === true ? 'skipped' : 'ready', items: selectRecommendations(entries, cached.items) }
    }
  } catch { /* Optional tab storage. */ }
  return { status: 'loading', items: [] }
}

export function WatchPicker(props: WatchPickerProps) {
  // Remount the selection if the underlying library changes; a stale selection
  // must not offer a just-watched movie as a new recommendation.
  const signature = JSON.stringify(props.entries.map(entry =>
    [entry.id, entry.media.id, entry.media.catalog_key, entry.status, entry.rating, entry.favorite])
    .sort((a, b) => String(a[0]).localeCompare(String(b[0]))))
  return <RecommendationSession key={props.ownerId + ':' + signature} {...props} signature={signature} />
}

function RecommendationSession(props: WatchPickerProps & { signature: string }) {
  const { ownerId, entries, authenticated, signature } = props
  const [seeds] = useState(() => recommendationSeeds(entries))
  const enabled = Boolean(authenticated && seeds.length)
  const [load, setLoad] = useState<RecommendationLoad>(() => loadRecommendations(ownerId, signature, entries, enabled))
  useEffect(() => {
    if (load.status !== 'loading') return
    let cancelled = false
    const pendingKey = ownerId + ':' + JSON.stringify(seeds)
    let request = pendingRecommendations.get(pendingKey)
    if (!request) {
      request = fetchTonightRecommendations(seeds).finally(() => pendingRecommendations.delete(pendingKey))
      pendingRecommendations.set(pendingKey, request)
    }
    request.then(items => {
      if (cancelled) return
      const selected = selectRecommendations(entries, items)
      try {
        sessionStorage.setItem(recommendationCacheKey(ownerId), JSON.stringify({ signature, items: selected }))
      } catch { /* Not required for selection. */ }
      setLoad({ status: 'ready', items: selected })
    }).catch(() => { if (!cancelled) setLoad({ status: 'error', items: [] }) })
    return () => { cancelled = true }
  }, [load.status, ownerId, signature])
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
    authenticated && !seeds.length ? 'Рекомендации появятся после добавления просмотренных фильмов.' :
    enabled && !load.items.length ? 'Пока нет новых похожих фильмов.' : ''
  } onRetry={load.status === 'error' || load.status === 'skipped' ? () => setLoad({ status: 'loading', items: [] }) : undefined} />
}

function WatchPickerBoard({ ownerId, entries, onOpenEntry, onWatchlist, keyboardEnabled = true,
  recommendations, recommendationNotice, onRetry }: WatchPickerProps & {
  recommendations: Media[]
  recommendationNotice: string
  onRetry?: () => void
}) {
  const [state, setState] = useState(() => loadPicker(entries, ownerId, recommendations))
  const current = state.deck[state.decisions.length]
  const candidates = pickedEntries(state)
  const winner = state.deck.find(entry => entry.id === state.winnerId)
  const remaining = state.deck.length - state.decisions.length
  const dispatch = (action: Action) => setState(previous => transitionPicker(previous, action))
  const vote = (id: string, keep: boolean) => dispatch({ type: 'vote', id, keep })
  const restart = () => setState(createPicker(entries, recommendations))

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
          onClick={restart}><RotateCcw size={16} /> Начать заново</button>}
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
            <p className="watch-source-count">В планах: {state.deck.filter(item => item.source === 'planned').length}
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
