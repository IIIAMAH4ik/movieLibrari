import { useEffect, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'
import { createPortal } from 'react-dom'
import { ArrowDown, ArrowUp, ArrowLeft, ArrowRight, GripVertical, Search, Star, X } from 'lucide-react'
import { Modal, Poster } from './components'
import { TOP_TIERS, formatRating } from './types'
import type { Entry, TopMove, TopPlacement, TopTier } from './types'

const POOL = 'pool'
const PAGE_SIZE = 48

export function entryTier(entry: Entry): TopTier | null {
  return entry.status === 'watched' && entry.top_tier && TOP_TIERS.includes(entry.top_tier)
    ? entry.top_tier
    : null
}

export function tierEntries(entries: Entry[], tier: TopTier): Entry[] {
  return entries.filter(entry => entryTier(entry) === tier).sort((a, b) =>
    (a.top_position ?? Number.MAX_SAFE_INTEGER) - (b.top_position ?? Number.MAX_SAFE_INTEGER)
    || a.id.localeCompare(b.id),
  )
}

// Pure optimistic move. The same relative-order algorithm runs in the database.
export function moveTopLocally(entries: Entry[], move: TopMove): Entry[] {
  const item = entries.find(entry => entry.id === move.entryId && entry.status === 'watched')
  if (!item || (move.tier !== null && !TOP_TIERS.includes(move.tier))) return entries
  const old = entryTier(item)
  if ((move.tier === null && move.beforeId !== null) || move.beforeId === item.id) return entries
  if (old === null && move.tier === null) return entries

  const positions = new Map<string, { top_tier: TopTier | null; top_position: number | null }>()
  if (move.tier !== null) {
    const row = tierEntries(entries, move.tier)
    const ids = row.filter(e => e.id !== item.id).map(e => e.id)
    const index = move.beforeId === null ? ids.length : ids.indexOf(move.beforeId)
    if (index < 0) return entries
    ids.splice(index, 0, item.id)
    if (old === move.tier && ids.every((id, i) => row[i]?.id === id)) return entries
    ids.forEach((id, i) => positions.set(id, { top_tier: move.tier, top_position: i }))
  } else {
    positions.set(item.id, { top_tier: null, top_position: null })
  }
  if (old !== null && old !== move.tier) {
    tierEntries(entries, old).filter(e => e.id !== item.id).forEach((e, i) =>
      positions.set(e.id, { top_tier: old, top_position: i }),
    )
  }
  return entries.map(entry => {
    const placement = positions.get(entry.id)
    return placement && (entry.top_tier !== placement.top_tier || entry.top_position !== placement.top_position)
      ? { ...entry, ...placement }
      : entry
  })
}

export function applyTopPlacements(entries: Entry[], owner: string, updates: TopPlacement[]): Entry[] {
  const byId = new Map(updates.map(p => [p.entry_id, p]))
  return entries.map(entry => {
    const p = byId.get(entry.id)
    if (!p || entry.user_id !== owner) return entry
    return {
      ...entry,
      top_tier: entry.status === 'watched' ? p.top_tier : null,
      top_position: entry.status === 'watched' ? p.top_position : null,
    }
  })
}

type Target = { tier: TopTier | null; beforeId: string | null }
type PointerDrag = {
  id: string; pointerId: number; startX: number; startY: number
  x: number; y: number; active: boolean; capture: HTMLButtonElement
}
type PoolFilter = 'all' | 'movie' | 'tv'

function message(error: unknown) {
  return error && typeof error === 'object' && 'message' in error && typeof error.message === 'string'
    ? error.message : 'Не удалось сохранить топ. Попробуй ещё раз.'
}

function labelFor(entry: Entry) {
  return entry.media.title + (entry.media.year ? ' (' + entry.media.year + ')' : '')
}

// A drop on the right half of a poster inserts after it, the left half inserts before it.
function dropTarget(entries: Entry[], movingId: string, x: number, y: number): Target | null {
  const hit = document.elementFromPoint(x, y)
  const zone = hit?.closest<HTMLElement>('[data-top-zone]')
  if (!zone) return null
  const value = zone.dataset.topZone
  if (value === POOL) return { tier: null, beforeId: null }
  if (!TOP_TIERS.includes(value as TopTier)) return null
  const tier = value as TopTier
  const card = hit?.closest<HTMLElement>('[data-top-entry]')
  const row = tierEntries(entries, tier)
  if (!card || !zone.contains(card)) return { tier, beforeId: null }
  const hovered = card.dataset.topEntry
  const index = row.findIndex(e => e.id === hovered)
  if (index < 0) return { tier, beforeId: null }
  const rect = card.getBoundingClientRect()
  if (hovered !== movingId && x < rect.left + rect.width / 2) {
    return { tier, beforeId: hovered! }
  }
  const next = row.slice(index + 1).find(e => e.id !== movingId)
  return { tier, beforeId: next?.id ?? null }
}

function sameTarget(a: Target | null, b: Target | null) {
  return a === b || (a !== null && b !== null && a.tier === b.tier && a.beforeId === b.beforeId)
}

/** Public profile: display placed works only, in the owner's saved order.
 *  Deliberately has no edit state, drag handlers, drop zones, or write callback. */
export function PublicTierList({ entries, onMovie }: {
  entries: Entry[]
  onMovie: (entry: Entry) => void
}) {
  const rows = TOP_TIERS.map(tier => ({ tier, list: tierEntries(entries, tier) }))
  const count = rows.reduce((sum, row) => sum + row.list.length, 0)

  return (
    <div className="top-page top-readonly">
      <div className="page-heading top-heading">
        <div><h1>Топ</h1></div>
        <div className="top-heading-actions">
          <span className="muted" role="status">В топе: {count}</span>
        </div>
      </div>
      {count === 0 ? (
        <div className="panel public-top-empty muted">Пользователь пока не составил топ.</div>
      ) : (
        <div className="top-board" aria-label="Уровни топа пользователя">
          {rows.map(({ tier, list }) => (
            <section className="top-row" key={tier} aria-label={'Уровень ' + tier}>
              <div className="top-tier-label" data-level={tier}>{tier}</div>
              <div className="top-row-items">
                {list.map(entry => (
                  <button key={entry.id} type="button" className="top-card top-card-view"
                    title={labelFor(entry)} aria-label={'Открыть карточку: ' + labelFor(entry)}
                    draggable={false} onClick={() => onMovie(entry)}>
                    <div className="top-card-image"><Poster media={entry.media} /></div>
                  </button>
                ))}
                {!list.length && <span className="top-empty-line" aria-hidden="true" />}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  )
}

export function TierList({ entries, onMove }: {
  entries: Entry[]
  onMove: (move: TopMove) => Promise<void>
}) {
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<PoolFilter>('all')
  const [visible, setVisible] = useState(PAGE_SIZE)
  const [pending, setPending] = useState<TopMove | null>(null)
  const [error, setError] = useState('')
  const [pickerId, setPickerId] = useState<string | null>(null)
  const [dragging, setDragging] = useState<string | null>(null)
  const [target, setTarget] = useState<Target | null>(null)
  const pointer = useRef<PointerDrag | null>(null)
  const ghost = useRef<HTMLDivElement>(null)
  const frame = useRef<number | null>(null)
  const saving = useRef(false)
  const suppressClickUntil = useRef(0)
  const boardRef = useRef<HTMLDivElement>(null)
  const poolRef = useRef<HTMLElement>(null)

  const displayed = pending ? moveTopLocally(entries, pending) : entries
  const watched = displayed.filter(e => e.status === 'watched')
  const pool = watched.filter(e => entryTier(e) === null)
  const search = query.trim().toLocaleLowerCase('ru').replaceAll('ё', 'е')
  const filtered = pool.filter(entry =>
    (filter === 'all' || entry.media.type === filter) &&
    entry.media.title.toLocaleLowerCase('ru').replaceAll('ё', 'е').includes(search),
  )
  const dragEntry = watched.find(e => e.id === dragging)
  const pickerEntry = watched.find(e => e.id === pickerId)

  function updateTarget(drag: PointerDrag) {
    const next = dropTarget(entries, drag.id, drag.x, drag.y)
    setTarget(old => sameTarget(old, next) ? old : next)
    if (ghost.current) {
      ghost.current.style.transform = 'translate3d(' + (drag.x + 12) + 'px,' + (drag.y - 48) + 'px,0)'
    }
  }

  function scrollOnDrag() {
    const drag = pointer.current
    if (!drag?.active) return
    const edge = 100
    let speed = 0
    if (drag.y < edge) speed = -Math.ceil((edge - drag.y) / 7)
    else if (drag.y > window.innerHeight - edge) speed = Math.ceil((drag.y - window.innerHeight + edge) / 7)
    if (speed) {
      window.scrollBy(0, speed)
      updateTarget(drag)
    }
    frame.current = requestAnimationFrame(scrollOnDrag)
  }

  function clearDrag() {
    const drag = pointer.current
    pointer.current = null
    if (frame.current !== null) cancelAnimationFrame(frame.current)
    frame.current = null
    if (drag?.capture.hasPointerCapture(drag.pointerId)) drag.capture.releasePointerCapture(drag.pointerId)
    if (drag?.active) suppressClickUntil.current = Date.now() + 400
    setDragging(null)
    setTarget(null)
  }

  useEffect(() => {
    return () => {
      const drag = pointer.current
      pointer.current = null
      if (frame.current !== null) cancelAnimationFrame(frame.current)
      if (drag?.capture.hasPointerCapture(drag.pointerId)) drag.capture.releasePointerCapture(drag.pointerId)
    }
  }, [])

  useEffect(() => {
    if (!dragging) return
    const cancel = (e: KeyboardEvent) => { if (e.key === 'Escape') clearDrag() }
    window.addEventListener('keydown', cancel)
    window.addEventListener('blur', clearDrag)
    return () => {
      window.removeEventListener('keydown', cancel)
      window.removeEventListener('blur', clearDrag)
    }
  }, [dragging])

  async function commit(move: TopMove) {
    if (saving.current || moveTopLocally(entries, move) === entries) return
    saving.current = true
    setPickerId(null)
    setError('')
    setPending(move)
    try {
      await onMove(move)
    } catch (err) {
      setError(message(err))
    } finally {
      saving.current = false
      setPending(null)
    }
  }

  function start(event: ReactPointerEvent<HTMLButtonElement>, entry: Entry) {
    if (saving.current || pointer.current || !event.isPrimary || event.button !== 0) return
    // On touchscreens a small drag grip leaves the rest of the card available for scrolling/tapping.
    if (event.pointerType === 'touch' && !(event.target as HTMLElement).closest('.top-touch-grip')) return
    event.currentTarget.setPointerCapture(event.pointerId)
    pointer.current = {
      id: entry.id, pointerId: event.pointerId,
      startX: event.clientX, startY: event.clientY,
      x: event.clientX, y: event.clientY,
      active: false, capture: event.currentTarget,
    }
  }

  function move(event: ReactPointerEvent<HTMLButtonElement>) {
    const drag = pointer.current
    if (!drag || drag.pointerId !== event.pointerId) return
    drag.x = event.clientX
    drag.y = event.clientY
    if (!drag.active && Math.hypot(drag.x - drag.startX, drag.y - drag.startY) >= 8) {
      drag.active = true
      setDragging(drag.id)
      frame.current = requestAnimationFrame(scrollOnDrag)
    }
    if (drag.active) {
      event.preventDefault()
      updateTarget(drag)
    }
  }

  function finish(event: ReactPointerEvent<HTMLButtonElement>) {
    const drag = pointer.current
    if (!drag || drag.pointerId !== event.pointerId) return
    const destination = drag.active ? dropTarget(entries, drag.id, event.clientX, event.clientY) : null
    clearDrag()
    if (destination) void commit({ entryId: drag.id, ...destination })
  }

  function cancel(event: ReactPointerEvent<HTMLButtonElement>) {
    if (pointer.current?.pointerId === event.pointerId) clearDrag()
  }

  function card(entry: Entry, inPool = false) {
    const before = !inPool && dragging && target?.tier === entryTier(entry) && target?.beforeId === entry.id
    return (
      <button
        key={entry.id}
        type="button"
        className={'top-card' + (inPool ? ' top-card-pool' : '') +
          (dragging === entry.id ? ' top-card-dragging' : '') + (before ? ' top-card-before' : '')}
        data-top-entry={entry.id}
        disabled={pending !== null}
        aria-label={'Распределить: ' + labelFor(entry)}
        title={labelFor(entry)}
        draggable={false}
        onDragStart={event => event.preventDefault()}
        onPointerDown={event => start(event, entry)}
        onPointerMove={move}
        onPointerUp={finish}
        onPointerCancel={cancel}
        onLostPointerCapture={cancel}
        onClick={() => {
          if (Date.now() >= suppressClickUntil.current && !saving.current) setPickerId(entry.id)
        }}
      >
        <div className="top-card-image">
          <Poster media={entry.media} />
          {inPool && entry.rating != null && (
            <span className="rating-pill"><Star size={11} fill="currentColor" />{formatRating(entry.rating)}</span>
          )}
        </div>
        <span className="top-touch-grip" aria-hidden="true"><GripVertical size={15} /></span>
        {inPool && <span className="top-card-title">{entry.media.title}</span>}
      </button>
    )
  }

  const currentPickerTier = pickerEntry ? entryTier(pickerEntry) : null
  const pickerRow = currentPickerTier ? tierEntries(displayed, currentPickerTier) : []
  const pickerIndex = pickerRow.findIndex(e => e.id === pickerId)

  return (
    <div className="top-page">
      <div className="page-heading top-heading">
        <div>
          <h1>Мой Топ</h1>
          <p>Перетащи просмотренное по уровням или нажми на постер.</p>
        </div>
        <div className="top-heading-actions">
          <span className="muted" role="status">{watched.length - pool.length} из {watched.length}</span>
          <button type="button" className="secondary" onClick={() => poolRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })}>
            <ArrowDown size={16} /> К списку
          </button>
        </div>
      </div>
      <div className="top-board" ref={boardRef} aria-label="Уровни топа">
        {TOP_TIERS.map(tier => {
          const list = tierEntries(displayed, tier)
          const hovered = dragging !== null && target?.tier === tier
          return (
            <section className={'top-row' + (hovered ? ' top-row-hover' : '')}
              key={tier} data-top-zone={tier} aria-label={'Уровень ' + tier}>
              <div className="top-tier-label" data-level={tier}>{tier}</div>
              <div className="top-row-items">
                {list.map(entry => card(entry))}
                {list.length === 0 && <span className="top-empty-line" aria-hidden="true" />}
                {hovered && target?.beforeId === null && <span className="top-insertion-end" aria-hidden="true" />}
              </div>
            </section>
          )
        })}
      </div>

      <section
        className={'panel top-pool' + (dragging !== null && target?.tier === null ? ' top-pool-hover' : '')}
        data-top-zone={POOL} ref={poolRef} aria-label="Просмотренное вне топа"
      >
        <div className="top-pool-heading">
          <div className="top-pool-title">
            <h2>Просмотренное</h2>
            <span className="muted small">{pool.length} вне топа</span>
          </div>
          <div className="top-pool-controls">
            <label className="search-field">
              <Search size={16} />
              <input value={query} placeholder="Поиск по названию" aria-label="Поиск в просмотренном"
                onChange={event => { setQuery(event.target.value); setVisible(PAGE_SIZE) }} />
            </label>
            <div className="segmented" aria-label="Тип работы">
              {([['all', 'Все'], ['movie', 'Фильмы'], ['tv', 'Сериалы']] as const).map(([value, label]) => (
                <button type="button" key={value} className={filter === value ? 'active' : ''}
                  aria-pressed={filter === value} onClick={() => { setFilter(value); setVisible(PAGE_SIZE) }}>{label}</button>
              ))}
            </div>
            <button type="button" className="icon-button" title="К уровням" aria-label="К уровням"
              onClick={() => boardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })}><ArrowUp size={18} /></button>
          </div>
        </div>
        {filtered.length ? (
          <div className="top-pool-grid">
            {filtered.slice(0, visible).map(e => card(e, true))}
          </div>
        ) : (
          <p className="top-pool-empty muted">
            {watched.length === 0 ? 'В медиатеке пока нет просмотренных работ.'
              : pool.length === 0 ? 'Все просмотренные уже распределены. Перетащи сюда постер, чтобы убрать его из топа.'
                : 'По этому запросу ничего не найдено.'}
          </p>
        )}
        {filtered.length > visible && (
          <button className="secondary top-more" type="button" onClick={() => setVisible(n => n + PAGE_SIZE)}>
            Показать ещё ({Math.min(PAGE_SIZE, filtered.length - visible)})
          </button>
        )}
      </section>

      {pickerEntry && (
        <Modal title="Уровень в топе" onClose={() => setPickerId(null)}>
          <div className="top-picker-film">
            <Poster media={pickerEntry.media} />
            <div><strong>{pickerEntry.media.title}</strong><p className="muted small">{pickerEntry.media.year || '—'} · {currentPickerTier ?? 'Вне топа'}</p></div>
          </div>
          <div className="top-picker-levels">
            {TOP_TIERS.map(tier => (
              <button type="button" key={tier} data-level={tier} className="top-tier-choice"
                aria-pressed={currentPickerTier === tier} disabled={currentPickerTier === tier}
                onClick={() => void commit({ entryId: pickerEntry.id, tier, beforeId: null })}>{tier}</button>
            ))}
          </div>
          {currentPickerTier && (
            <div className="top-picker-actions">
              <button type="button" className="secondary" disabled={pickerIndex <= 0}
                onClick={() => void commit({ entryId: pickerEntry.id, tier: currentPickerTier, beforeId: pickerRow[pickerIndex - 1].id })}>
                <ArrowLeft size={16} /> Раньше
              </button>
              <button type="button" className="secondary" disabled={pickerIndex >= pickerRow.length - 1}
                onClick={() => void commit({ entryId: pickerEntry.id, tier: currentPickerTier, beforeId: pickerRow[pickerIndex + 2]?.id ?? null })}>
                Позже <ArrowRight size={16} />
              </button>
              <button type="button" className="secondary"
                onClick={() => void commit({ entryId: pickerEntry.id, tier: null, beforeId: null })}>Убрать из топа</button>
            </div>
          )}
        </Modal>
      )}
      {dragEntry && createPortal(
        <>
          <div ref={ghost} className="top-drag-ghost"
            style={{ transform: 'translate3d(' + ((pointer.current?.x ?? 0) + 12) + 'px,' + ((pointer.current?.y ?? 0) - 48) + 'px,0)' }}
            aria-hidden="true">
            <Poster media={dragEntry.media} />
          </div>
          <div className="top-quick-drop" aria-hidden="true">
            {TOP_TIERS.map(tier => <div key={tier} data-top-zone={tier} data-level={tier}
              className={'top-tier-label' + (target?.tier === tier ? ' top-quick-active' : '')}>{tier}</div>)}
            <div data-top-zone={POOL} className={'top-quick-pool' + (target?.tier === null ? ' top-quick-active' : '')}>Вне топа</div>
          </div>
        </>, document.body,
      )}
      {(pending || error) && (
        <div className={'top-save-feedback' + (error ? ' top-save-error' : '')} role={error ? 'alert' : 'status'}>
          <span>{error || 'Сохранение топа…'}</span>
          {error && <button type="button" className="icon-button" onClick={() => setError('')} aria-label="Закрыть ошибку"><X size={16} /></button>}
        </div>
      )}
    </div>
  )
}
